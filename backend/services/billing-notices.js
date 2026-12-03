const BillingNotice = require("../models/BillingNotice");
const BillingSettings = require("../models/BillingSettings");
const Invoice = require("../models/Invoice");
const Subscription = require("../models/Subscription");
const User = require("../models/User");
const { emailConfigured, sendEmail } = require("./email");
const { paymentRisk } = require("./payment-risk");
const streamingProviders = require("../../shared/streaming-providers.json");

const defaultTemplates = {
  renewalSubject: "Upcoming Ledger renewal",
  renewalText: "Hi {{name}},\n\n{{subscription}} renews on {{date}} for {{amount}}. {{advice}}\n\nOpen Ledger to review your subscription.",
  failureSubject: "A Ledger payment needs attention",
  failureText: "Hi {{name}},\n\nThe {{amount}} payment for {{subscription}} did not complete. {{advice}}\n\nOpen Ledger to review the invoice."
};
const supported = new Set(["name", "subscription", "date", "amount", "advice"]);
const day = 86400000;
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

function validateTemplates(templates) {
  if (!templates || typeof templates !== "object" || Array.isArray(templates) ||
      Object.keys(templates).length !== Object.keys(defaultTemplates).length) return false;
  return Object.keys(defaultTemplates).every(key => {
    const value = templates[key];
    if (typeof value !== "string" || !value.trim() || value.length > (key.endsWith("Subject") ? 120 : 2000)) return false;
    if (key.endsWith("Subject") && /[\r\n]/.test(value)) return false;
    const remaining = value.replace(/\{\{(\w+)\}\}/g, (token, name) => supported.has(name) ? "" : token);
    return !remaining.includes("{{") && !remaining.includes("}}") &&
      (!key.endsWith("Text") || value.includes("{{advice}}"));
  });
}

function render(template, fields) {
  return template.replace(/\{\{(\w+)\}\}/g, (token, field) => fields[field] ?? token);
}

function adviceFor(type, prediction, sandbox = false) {
  if (sandbox) {
    return prediction.available && prediction.environment === "sandbox" && prediction.risk === "high"
      ? "Use a Stripe test card configured for a successful payment to verify recovery."
      : "Review the sandbox invoice and use Stripe test card details.";
  }
  if (prediction.available && prediction.environment === "live" && prediction.risk === "high") {
    return type === "renewal" ? "Review the payment method and available funds before the renewal."
      : "Before retrying, check the card details and available funds, or try another payment method.";
  }
  return type === "renewal" ? "Review your billing details when convenient." : "Review your payment details before trying again.";
}

function trackedRenewalAdvice(subscription) {
  const provider = streamingProviders[subscription.streamingProvider];
  const review = "Review the subscription or AutoPay mandate before the renewal date if you don’t want it to renew.";
  const message = subscription.autopayStatus === "on"
    ? "You marked AutoPay as on. Your provider may charge you automatically. " + review
    : subscription.autopayStatus === "off"
      ? "You marked AutoPay as off. If you want to renew, check the amount and pay through your provider."
      : "Check whether AutoPay is on. If it is, your provider may charge you automatically. " + review;
  return [message, provider && `Provider account or billing help: ${provider.billingUrl}`,
    "After payment, record it in Ledger."].filter(Boolean).join("\n\n");
}

async function claimNotice(id, now = new Date()) {
  let notice;
  try {
    notice = await BillingNotice.findOneAndUpdate({
      _id: id, state: { $ne: "accepted" }, nextAttemptAt: { $lte: now }, attempts: { $lt: 3 }
    }, { $set: { state: "sending", nextAttemptAt: new Date(+now + 30 * 60000) }, $inc: { attempts: 1 } }, {
      upsert: true, returnDocument: "after", setDefaultsOnInsert: false
    });
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
  return notice;
}

async function finishNotice(notice, result) {
  await BillingNotice.updateOne({ _id: notice._id, attempts: notice.attempts }, {
    $set: { state: result.status, providerId: result.providerId }
  });
}

async function processNotice(type, id, subscription, amountInPaise, date, templates, sandbox = false) {
  const user = await User.findById(subscription.user);
  if (!user) return;
  const notice = await claimNotice(id);
  if (!notice) return;
  const tracked = subscription.billingMode === "external";
  const prediction = tracked ? { available: false } : await paymentRisk(subscription).catch(() => ({ available: false }));
  const fields = {
    name: user.name, subscription: subscription.name, amount: money.format(amountInPaise / 100),
    date: date.toISOString().slice(0, 10),
    advice: tracked && type === "renewal" ? trackedRenewalAdvice(subscription) : adviceFor(type, prediction, sandbox)
  };
  const result = await sendEmail(type, user.email, {
    subject: (sandbox ? "[Sandbox] " : "") + render(templates[type + "Subject"], fields),
    text: render(templates[type + "Text"], fields)
  }, id);
  await finishNotice(notice, result);
}

async function processBillingNotices(now = new Date()) {
  if (!emailConfigured()) return;
  const billingEnabled = process.env.ENABLE_BILLING_EMAILS === "true";
  const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now));
  const settings = await BillingSettings.findById("global");
  const templates = { ...defaultTemplates, ...Object.fromEntries(settings?.templates || []) };
  const subscriptions = Subscription.find({
    status: { $in: ["active", "trialing"] },
    $or: [
      { billingMode: { $in: ["external", "demo"] }, renewalReminders: true, nextBillingDate: { $gte: today, $lt: new Date(+today + 4 * day) } },
      ...(billingEnabled ? [{ billingMode: { $nin: ["demo", "external"] }, nextBillingDate: { $gt: now, $lte: new Date(+now + 3 * day) } }] : [])
    ]
  }).cursor();
  for await (const subscription of subscriptions) {
    const date = subscription.nextBillingDate;
    await processNotice("renewal", `renewal/${subscription.id}/${date.toISOString()}`,
      subscription, subscription.priceInPaise, date, templates, subscription.billingMode === "demo");
  }
  const invoices = Invoice.find({
    status: "past_due", paymentProvider: "stripe", firstFailedAt: { $gte: new Date(+now - 7 * day), $lte: now }
  }).cursor();
  for await (const invoice of invoices) {
    const subscription = await Subscription.findOne({
      _id: invoice.subscription, user: invoice.user, deletedAt: null,
      $or: [
        { billingMode: "demo", renewalReminders: true, status: { $ne: "canceled" } },
        ...(billingEnabled ? [{ billingMode: { $ne: "demo" } }] : [])
      ]
    });
    if (subscription) await processNotice("failure", `failure/${invoice.id}`, subscription,
      invoice.amountInPaise, invoice.firstFailedAt, templates, invoice.paymentEnvironment === "sandbox");
  }
}

module.exports = { defaultTemplates, validateTemplates, render, adviceFor, trackedRenewalAdvice, processBillingNotices, claimNotice, finishNotice };
