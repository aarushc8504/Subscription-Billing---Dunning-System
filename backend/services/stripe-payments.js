const Stripe = require("stripe");
const mongoose = require("mongoose");
const { createHash, randomUUID } = require("node:crypto");
const { coversSandboxRenewal } = require("./automatic-invoices");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Subscription = require("../models/Subscription");
const User = require("../models/User");
const WebhookEvent = require("../models/WebhookEvent");
const { getRetryDays, retryDate } = require("./retry-policy");

const payable = ["open", "past_due"];
const stripeEvents = ["payment_intent.succeeded", "payment_intent.payment_failed"];
const hiddenInvoiceFields = "-stripeCheckout -stripeRetry";
const retryRecoveryWindow = 23 * 60 * 60 * 1000;
const checkoutDetails = { expand: ["payment_intent.latest_charge"] };

function problem(status, message) {
  return Object.assign(new Error(message), { status, public: true });
}

function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_")) throw problem(503, "Stripe sandbox payments are unavailable.");
  return new Stripe(key, {
    timeout: 8000, maxNetworkRetries: 1, httpClient: Stripe.createFetchHttpClient()
  });
}

function checkoutMetadata(invoice, kind, key) {
  return { ledgerInvoice: String(invoice._id), ledgerUser: String(invoice.user), kind, key };
}

function verifyPayable(invoice, now = new Date()) {
  if (!invoice) throw problem(404, "Invoice not found.");
  if (!payable.includes(invoice.status) || !Number.isSafeInteger(invoice.amountInPaise) ||
      invoice.amountInPaise <= 0 || !invoice.billingPeriodStart || invoice.billingPeriodStart > now) {
    throw problem(400, "Only a positive unpaid invoice in its billing period can be paid.");
  }
}

async function clearExpiredCheckout(client, invoice, now) {
  const reserved = invoice.stripeCheckout;
  if (!reserved?.key) return true;
  if (reserved.expiresAt > now) return false;
  if (reserved.sessionId) {
    const checkout = await client.checkout.sessions.retrieve(reserved.sessionId);
    if (checkout.status !== "expired") return false;
  } else {
    // The immutable Stripe expiry also covers a session created before its ID was saved.
    if (now - reserved.expiresAt < 60000) return false;
  }
  await Invoice.updateOne({ _id: invoice._id, "stripeCheckout.key": reserved.key }, { $unset: { stripeCheckout: 1 } });
  return true;
}

async function confirmCompletedCheckout(invoice, checkout) {
  const intent = checkout.payment_intent;
  if (checkout.id !== invoice.stripeCheckout.sessionId || checkout.livemode !== false ||
      checkout.status !== "complete" || checkout.payment_status !== "paid" || intent?.status !== "succeeded" ||
      intent.metadata?.kind !== "checkout" || intent.metadata.ledgerInvoice !== invoice.id ||
      intent.metadata.ledgerUser !== String(invoice.user) || intent.metadata.key !== invoice.stripeCheckout.key) return false;
  const recorded = await recordStripeEvent({
    id: "checkout_reconciliation_" + intent.id, type: "payment_intent.succeeded",
    livemode: false, created: intent.latest_charge?.created, data: { object: intent }
  });
  return recorded || Boolean(await Invoice.exists({ _id: invoice._id, user: invoice.user, status: "paid" }));
}

async function confirmCheckout(user, id) {
  const invoice = await Invoice.findOne({ _id: id, user: user._id });
  if (!invoice) throw problem(404, "Invoice not found.");
  if (invoice.status === "paid") return true;
  if (!payable.includes(invoice.status) || !invoice.stripeCheckout?.sessionId) return false;
  const checkout = await stripeClient().checkout.sessions.retrieve(invoice.stripeCheckout.sessionId, checkoutDetails);
  return confirmCompletedCheckout(invoice, checkout);
}

async function createCheckout(user, id, saveCard) {
  if (!process.env.STRIPE_WEBHOOK_SECRET || !process.env.PUBLIC_APP_URL) {
    throw problem(503, "Stripe sandbox checkout is unavailable.");
  }
  const client = stripeClient();
  const now = new Date();
  let invoice = await Invoice.findOne({ _id: id, user: user._id });
  if (invoice?.status === "paid") return null;
  verifyPayable(invoice, now);
  if (invoice.stripeRetry?.key) throw problem(409, "An automatic payment is awaiting confirmation.");
  if (invoice.stripeCheckout?.key && await clearExpiredCheckout(client, invoice, now)) {
    invoice = await Invoice.findOne({ _id: id, user: user._id });
    verifyPayable(invoice, now);
  }
  if (!invoice.stripeCheckout?.key) {
    const reservation = {
      key: randomUUID(),
      expiresAt: new Date(Math.floor((Date.now() + 35 * 60000) / 1000) * 1000),
      saveCard
    };
    invoice = await Invoice.findOneAndUpdate({
      _id: id, user: user._id, status: { $in: payable },
      "stripeCheckout.key": { $exists: false }, "stripeRetry.key": { $exists: false }
    }, { $set: { stripeCheckout: reservation } }, { returnDocument: "after" });
    if (!invoice) throw problem(409, "The invoice changed. Refresh and try again.");
  }
  const hold = invoice.stripeCheckout;
  if (hold.sessionId) {
    const checkout = await client.checkout.sessions.retrieve(hold.sessionId, checkoutDetails);
    if (await confirmCompletedCheckout(invoice, checkout)) return null;
    if (checkout.status === "open" && checkout.url) {
      if (hold.saveCard !== saveCard) throw problem(409, "Reopen the checkout with the same retry preference you selected before.");
      return checkout.url;
    }
    throw problem(409, "This checkout is awaiting confirmation. Refresh the invoice shortly.");
  }
  if (hold.saveCard !== saveCard) throw problem(409, "Reopen the checkout with the same retry preference you selected before.");
  if (hold.expiresAt.getTime() - Date.now() < 31 * 60000) {
    throw problem(409, "The previous checkout request is expiring. Try again once it expires.");
  }
  const returnUrl = new URL("/dashboard?invoice=" + invoice.id, process.env.PUBLIC_APP_URL).href;
  const checkout = await client.checkout.sessions.create({
    mode: "payment", allowed_payment_method_types: ["card"],
    customer_creation: "always",
    expires_at: Math.floor(hold.expiresAt.getTime() / 1000),
    line_items: [{ quantity: 1, price_data: {
      currency: invoice.currency.toLowerCase(), unit_amount: invoice.amountInPaise,
      product_data: { name: invoice.description }
    } }],
    payment_intent_data: {
      metadata: checkoutMetadata(invoice, "checkout", hold.key),
      ...(hold.saveCard && { setup_future_usage: "off_session" })
    },
    success_url: returnUrl, cancel_url: returnUrl
  }, { idempotencyKey: `ledger-checkout-${hold.key}` });
  await Invoice.updateOne({ _id: id, "stripeCheckout.key": hold.key }, { $set: { "stripeCheckout.sessionId": checkout.id } });
  if (!checkout.url) throw problem(502, "Stripe did not return a checkout link.");
  return checkout.url;
}

async function cardSnapshot(intent) {
  let charge = intent.latest_charge;
  if (typeof charge === "string" && charge.startsWith("ch_")) {
    try {
      charge = await stripeClient().charges.retrieve(charge, { timeout: 3000, maxNetworkRetries: 0 });
    } catch {
      return {};
    }
  }
  const card = charge?.payment_method_details?.card;
  if (!/^\d{4}$/.test(card?.last4 || "")) return {};
  const identity = card.fingerprint || intent.payment_method;
  if (typeof identity !== "string" || !identity) return {};
  return {
    cardKey: createHash("sha256").update(identity).digest("hex"),
    cardBrand: /^[a-z0-9_]+$/.test(card.brand || "") ? card.brand : "card",
    cardLast4: card.last4
  };
}

async function recordStripeEvent(event) {
  const intent = event.data?.object;
  const metadata = intent?.metadata;
  if (event.livemode !== false || intent?.livemode !== false ||
      !stripeEvents.includes(event.type) || !mongoose.isObjectIdOrHexString(metadata?.ledgerInvoice) ||
      !mongoose.isObjectIdOrHexString(metadata?.ledgerUser) ||
      !["checkout", "retry"].includes(metadata?.kind) ||
      typeof metadata?.key !== "string" || typeof intent?.id !== "string" ||
      !Number.isSafeInteger(event.created) || typeof event.id !== "string") return false;

  const success = event.type === "payment_intent.succeeded";
  const retry = metadata.kind === "retry";
  const occurredAt = new Date(event.created * 1000);
  const providerAttemptKey = success || retry ? `${intent.id}:${success ? "succeeded" : "failed"}` : event.id;
  let cardDetails;
  try {
    return await mongoose.connection.transaction(async session => {
      if (await WebhookEvent.exists({ eventId: event.id }).session(session)) return false;
      const invoice = await Invoice.findOne({ _id: metadata.ledgerInvoice, user: metadata.ledgerUser }).session(session);
      if (!invoice || !payable.includes(invoice.status) ||
          (retry ? invoice.stripeRetry?.key : invoice.stripeCheckout?.key) !== metadata.key ||
          intent.amount !== invoice.amountInPaise || intent.currency !== invoice.currency.toLowerCase() ||
          (success && intent.amount_received !== invoice.amountInPaise) ||
          !invoice.billingPeriodStart || invoice.billingPeriodStart > occurredAt ||
          !(await User.exists({ _id: invoice.user }).session(session))) return false;
      if (await Payment.exists({ providerAttemptKey }).session(session)) return false;

      if (success) cardDetails ??= await cardSnapshot(intent);
      await WebhookEvent.create([{
        eventId: event.id, provider: "stripe", type: event.type,
        invoice: invoice._id, status: "processed", processedAt: new Date()
      }], { session });
      await Payment.create([{
        providerAttemptKey, user: invoice.user, invoice: invoice._id, provider: "stripe",
        environment: "sandbox", attemptKind: metadata.kind, occurredAt, currency: invoice.currency,
        amountInPaise: invoice.amountInPaise, status: success ? "succeeded" : "failed",
        paidAt: success ? occurredAt : null,
        ...cardDetails,
        failureReason: success ? null : "The payment provider declined the attempt."
      }], { session });

      invoice.paymentProvider = "stripe";
      invoice.paymentEnvironment = "sandbox";
      const subscription = await Subscription.findOne({ _id: invoice.subscription, user: invoice.user }).session(session);
      if (success) {
        invoice.status = "paid";
        invoice.paidAt = occurredAt;
        invoice.dunningStatus = invoice.firstFailedAt ? "recovered" : "not_started";
        invoice.nextRetryAt = null;
        invoice.stripeRetry = undefined;
        invoice.stripeCheckout = undefined;
        if (coversSandboxRenewal(subscription, invoice)) {
          subscription.currentPeriodStart = invoice.billingPeriodStart;
          subscription.nextBillingDate = invoice.billingPeriodEnd;
        }
        if (subscription?.status === "past_due") {
          const otherPastDue = await Invoice.exists({
            _id: { $ne: invoice._id }, user: invoice.user, subscription: invoice.subscription, status: "past_due"
          }).session(session);
          if (!otherPastDue) subscription.status = "active";
        }
        if (subscription && !retry && intent.setup_future_usage === "off_session" &&
            typeof intent.customer === "string" && typeof intent.payment_method === "string") {
          subscription.stripeCustomer = intent.customer;
          subscription.stripePaymentMethod = intent.payment_method;
          subscription.retryCardLast4 = cardDetails?.cardLast4 ?? intent.latest_charge?.payment_method_details?.card?.last4;
          await Invoice.updateMany({
            _id: { $ne: invoice._id }, user: invoice.user, subscription: invoice.subscription,
            paymentProvider: "stripe", dunningStatus: "awaiting_payment_method"
          }, { $set: { dunningStatus: "retrying", nextRetryAt: new Date() } }, { session });
        }
      } else if (invoice.dunningStatus !== "exhausted") {
        invoice.status = "past_due";
        invoice.firstFailedAt ||= occurredAt;
        invoice.retryDays ||= await getRetryDays(session);
        if (retry) {
          invoice.retryCount += 1;
          invoice.stripeRetry = undefined;
        }
        invoice.nextRetryAt = retryDate(invoice.firstFailedAt, invoice.retryDays, invoice.retryCount);
        invoice.dunningStatus = invoice.nextRetryAt ? "retrying" : "exhausted";
        if (subscription && !invoice.nextRetryAt) subscription.status = "canceled";
        else if (subscription?.status === "active" || subscription?.status === "trialing") subscription.status = "past_due";
      }

      if (subscription?.isModified()) await subscription.save({ session });
      await invoice.save({ session });
      return true;
    });
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

async function processStripeRetry(invoice, runNow = false) {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) return;
  const client = stripeClient();
  const now = new Date();
  if (!await clearExpiredCheckout(client, invoice, now)) return;
  const owner = await User.exists({ _id: invoice.user });
  const subscription = owner && await Subscription.findOne({
    _id: invoice.subscription, user: invoice.user, status: { $ne: "canceled" }
  }).select("+stripeCustomer +stripePaymentMethod");
  const filter = {
    _id: invoice._id, status: "past_due", dunningStatus: "retrying",
    retryCount: invoice.retryCount, nextRetryAt: runNow ? { $ne: null } : { $lte: now }, "stripeCheckout.key": { $exists: false }
  };
  if (!subscription?.stripeCustomer || !subscription?.stripePaymentMethod) {
    await Invoice.updateOne({ ...filter, "stripeRetry.key": { $exists: false } }, {
      $set: { dunningStatus: "awaiting_payment_method", nextRetryAt: null }
    });
    return;
  }
  if (!invoice.stripeRetry?.key) {
    invoice = await Invoice.findOneAndUpdate({ ...filter, "stripeRetry.key": { $exists: false } }, {
      $set: { stripeRetry: { key: randomUUID(), startedAt: now } }
    }, { returnDocument: "after" });
    if (!invoice) return;
  }
  const { key, startedAt, intentId } = invoice.stripeRetry;
  if (intentId || now - startedAt >= retryRecoveryWindow) return;
  let intent;
  try {
    intent = await client.paymentIntents.create({
      amount: invoice.amountInPaise, currency: invoice.currency.toLowerCase(),
      customer: subscription.stripeCustomer, payment_method: subscription.stripePaymentMethod,
      confirm: true, off_session: true,
      metadata: checkoutMetadata(invoice, "retry", key)
    }, { idempotencyKey: `ledger-retry-${key}` });
  } catch (error) {
    if (!error.payment_intent?.id) throw error;
    intent = error.payment_intent;
  }
  await Invoice.updateOne({ _id: invoice._id, "stripeRetry.key": key }, { $set: { "stripeRetry.intentId": intent.id } });
  return intent;
}

async function runDemoRetry(user, id) {
  const invoice = await Invoice.findOne({ _id: id, user: user._id, status: "past_due", paymentProvider: "stripe",
    paymentEnvironment: "sandbox", dunningStatus: "retrying", nextRetryAt: { $ne: null } });
  if (!invoice || !await Subscription.exists({ _id: invoice.subscription, user: user._id, billingMode: "demo",
    status: { $ne: "canceled" }, stripeCustomer: { $type: "string" }, stripePaymentMethod: { $type: "string" } })) {
    throw problem(409, "Choose a scheduled sandbox demo retry with a saved test card.");
  }
  const client = stripeClient();
  const hold = invoice.stripeCheckout;
  if (hold?.key) {
    if (!hold.sessionId) throw problem(409, "Checkout creation is still in progress.");
    let checkout = await client.checkout.sessions.retrieve(hold.sessionId, checkoutDetails);
    if (await confirmCompletedCheckout(invoice, checkout)) return "recovered";
    if (checkout.status === "open") checkout = await client.checkout.sessions.expire(hold.sessionId);
    if (checkout.status !== "expired") throw problem(409, "Checkout is awaiting confirmation.");
    await Invoice.updateOne({ _id: id, "stripeCheckout.key": hold.key }, { $unset: { stripeCheckout: 1 } });
    invoice.stripeCheckout = undefined;
  }
  const intent = invoice.stripeRetry?.intentId
    ? await client.paymentIntents.retrieve(invoice.stripeRetry.intentId) : await processStripeRetry(invoice, true);
  if (!intent) return "pending";
  const success = intent.status === "succeeded";
  if (!success && !["requires_payment_method", "requires_action"].includes(intent.status)) return "pending";
  await recordStripeEvent({ id: "retry_confirmation_" + intent.id, livemode: intent.livemode,
    created: Math.floor(Date.now() / 1000), type: success ? "payment_intent.succeeded" : "payment_intent.payment_failed",
    data: { object: intent } });
  return (await Invoice.findById(id)).dunningStatus;
}

function demoSubscription(user, id) {
  return { _id: id, user: user._id, billingMode: "demo", status: { $ne: "canceled" }, deletedAt: null };
}

async function startCardSetup(user, id) {
  if (!process.env.PUBLIC_APP_URL) throw problem(503, "Sandbox card setup is unavailable.");
  const client = stripeClient();
  const key = randomUUID();
  const subscription = await Subscription.findOneAndUpdate(demoSubscription(user, id),
    { $set: { stripeCardSetupKey: key } }).select("+stripeCustomer");
  if (!subscription) throw problem(404, "Active sandbox subscription not found.");
  const customer = subscription.stripeCustomer ?? (await client.customers.create(
    { metadata: { ledgerSubscription: id } }, { idempotencyKey: "ledger-demo-customer-" + id }
  )).id;
  const returnUrl = new URL("/dashboard", process.env.PUBLIC_APP_URL);
  const setup = await client.checkout.sessions.create({
    mode: "setup", currency: "inr", customer,
    metadata: { ledgerSubscription: id, key },
    success_url: returnUrl.href + "?cardSubscription=" + id + "&setup_session={CHECKOUT_SESSION_ID}",
    cancel_url: returnUrl.href,
    allowed_payment_method_types: ["card"]
  });
  return setup.url;
}

async function finishCardSetup(user, id, sessionId) {
  const filter = demoSubscription(user, id);
  const subscription = await Subscription.findOne(filter).select("+stripeCardSetupKey");
  if (!subscription) throw problem(404, "Active sandbox subscription not found.");
  if (!subscription.stripeCardSetupKey) return subscription.retryCardLast4 || null;
  const setup = await stripeClient().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  const intent = setup.setup_intent;
  const card = intent?.payment_method;
  if (setup.livemode !== false || setup.mode !== "setup" || setup.status !== "complete" ||
      setup.metadata?.ledgerSubscription !== id || setup.metadata.key !== subscription.stripeCardSetupKey ||
      intent?.status !== "succeeded" || intent.usage !== "off_session" || typeof setup.customer !== "string" ||
      card?.customer !== setup.customer || !/^\d{4}$/.test(card.card?.last4 || "")) {
    throw problem(409, "Stripe has not confirmed a reusable test card.");
  }
  const result = await Subscription.updateOne({ ...filter, stripeCardSetupKey: subscription.stripeCardSetupKey }, {
    $set: { stripeCustomer: setup.customer, stripePaymentMethod: card.id, retryCardLast4: card.card.last4 },
    $unset: { stripeCardSetupKey: 1 }
  });
  if (!result.matchedCount) throw problem(409, "The card setup changed. Refresh billing.");
  await Invoice.updateMany({ user: user._id, subscription: id, paymentProvider: "stripe",
    dunningStatus: "awaiting_payment_method", status: "past_due" }, { $set: { dunningStatus: "retrying", nextRetryAt: new Date() } });
  return card.card.last4;
}

module.exports = {
  confirmCheckout, createCheckout, recordStripeEvent, processStripeRetry, runDemoRetry,
  startCardSetup, finishCardSetup, stripeClient, hiddenInvoiceFields
};
