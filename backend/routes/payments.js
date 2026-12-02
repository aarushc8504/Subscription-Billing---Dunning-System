const express = require("express");
const { authenticate } = require("../middleware/auth");
const mongoose = require("mongoose");

const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Subscription = require("../models/Subscription");
const BillingNotice = require("../models/BillingNotice");
const { confirmCheckout, createCheckout, runDemoRetry, startCardSetup, finishCardSetup } = require("../services/stripe-payments");
const { getRetryDays, retryDate } = require("../services/retry-policy");
const { mockEnabled } = require("../services/dunning");

const router = express.Router();

router.use(authenticate);

router.get("/notifications", async (req, res) => {
  const [subscriptions, invoices] = await Promise.all([
    Subscription.find({ user: req.userId }).select("name").lean(),
    Invoice.find({ user: req.userId, firstFailedAt: { $ne: null } }).select("description").lean()
  ]);
  const titles = new Map(subscriptions.map(item => [`renewal/${item._id}`, item.name]));
  for (const item of invoices) titles.set(`failure/${item._id}`, item.description);
  const filters = [...titles.keys()].map(key => key.startsWith("renewal/") ? { _id: new RegExp("^" + key + "/") } : { _id: key });
  const notices = filters.length ? await BillingNotice.find({ $or: filters }).select("state attempts createdAt updatedAt")
    .sort({ updatedAt: -1 }).limit(100).lean() : [];
  res.json({ notices: notices.map(({ _id, ...notice }) => {
    const [type, id] = _id.split("/");
    return { ...notice, id: _id, type, title: titles.get(type + "/" + id) };
  }) });
});

router.post("/subscriptions/:id/retry-card", async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(400);
  res.json({ url: await startCardSetup(req.user, req.params.id) });
});

router.post("/subscriptions/:id/confirm-retry-card", async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !/^cs_test_[a-zA-Z0-9]+$/.test(req.body?.sessionId || "")) {
    return res.sendStatus(400);
  }
  res.json({ last4: await finishCardSetup(req.user, req.params.id, req.body.sessionId) });
});

router.post("/:invoiceId/run-demo-retry", async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.invoiceId)) return res.sendStatus(400);
  res.json({ status: await runDemoRetry(req.user, req.params.invoiceId) });
});

router.get("/", async (req, res) => {
  try {
    const payments = await Payment.find({
      user: req.userId,
      ...(mockEnabled() ? {} : { provider: { $ne: "mock" } })
    })
      .populate(
        { path: "invoice", select: "description amountInPaise status dueDate billingPeriodStart billingPeriodEnd", match: { user: req.userId } }
      )
      .select("-providerAttemptKey")
      .sort({ createdAt: -1 });

    return res.json({
      payments,
      count: payments.length
    });
  } catch (error) {
    console.error("Payment history error:", error.message);

    return res.status(500).json({
      message: "Could not load payment history."
    });
  }
});

router.post("/:invoiceId/checkout", async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.invoiceId) ||
      (req.body?.saveCard !== undefined && typeof req.body.saveCard !== "boolean")) {
    return res.status(400).json({ message: "Provide a valid invoice ID and card preference." });
  }
  const checkoutUrl = await createCheckout(req.user, req.params.invoiceId, req.body?.saveCard === true);
  res.json(checkoutUrl ? { checkoutUrl } : { paymentConfirmed: true });
});

router.post("/:invoiceId/confirm-checkout", async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.invoiceId)) {
    return res.status(400).json({ message: "Invalid invoice ID." });
  }
  const paymentConfirmed = await confirmCheckout(req.user, req.params.invoiceId);
  res.json({ paymentConfirmed });
});
router.post("/:invoiceId/attempt", async (req, res) => {
  if (!mockEnabled()) return res.sendStatus(404);
  try {
    const { invoiceId } = req.params;
    const { outcome } = req.body;

    if (!mongoose.isValidObjectId(invoiceId)) {
      return res.status(400).json({
        message: "Invalid invoice ID."
      });
    }

    if (!["success", "failure"].includes(outcome)) {
      return res.status(400).json({
        message: 'Outcome must be either "success" or "failure".'
      });
    }

    const invoice = await Invoice.findOne({
      _id: invoiceId,
      user: req.userId
    });

    if (!invoice) {
      return res.status(404).json({
        message: "Invoice not found."
      });
    }
    if (invoice.paymentProvider === "stripe" || invoice.stripeCheckout?.key) return res.sendStatus(409);
    invoice.paymentProvider = "mock";

    if (["paid", "void"].includes(invoice.status)) {
      return res.status(400).json({
        message: "This invoice cannot accept another payment attempt."
      });
    }

    if (invoice.dunningStatus === "exhausted") {
      return res.status(400).json({
        message: "Dunning is exhausted for this invoice."
      });
    }

    if (
      !Number.isSafeInteger(invoice.amountInPaise) ||
      invoice.amountInPaise <= 0
    ) {
      return res.status(400).json({
        message: "Invoice amount must be a positive integer in paise."
      });
    }

    const now = new Date();

    if (
      !invoice.billingPeriodStart ||
      Number.isNaN(new Date(invoice.billingPeriodStart).getTime())
    ) {
      return res.status(400).json({
        message: "Invoice billing period start is invalid."
      });
    }

    if (new Date(invoice.billingPeriodStart) > now) {
      return res.status(400).json({
        message: "Payment is not allowed before the billing period starts."
      });
    }

    const payment = await Payment.create({
      user: req.userId,
      invoice: invoice._id,
      amountInPaise: invoice.amountInPaise,
      currency: invoice.currency,
      provider: "mock",
      status: outcome === "success" ? "succeeded" : "failed",
      failureReason:
        outcome === "failure"
          ? "Simulated payment failure"
          : null,
      paidAt: outcome === "success" ? now : null
    });

    if (outcome === "success") {
      invoice.status = "paid";
      invoice.paidAt = now;
      invoice.dunningStatus = "recovered";
      invoice.nextRetryAt = null;

      await invoice.save();

      const subscription = await Subscription.findOne({
        _id: invoice.subscription,
        user: req.userId
      });

      if (subscription && subscription.status === "past_due") {
        subscription.status = "active";
        await subscription.save();
      }

      return res.json({
        message: "Mock payment succeeded. Automatic retries stopped.",
        payment,
        invoice,
        subscriptionStatus: subscription
          ? subscription.status
          : null
      });
    }

    invoice.status = "past_due";

    if (!invoice.firstFailedAt) {
      invoice.firstFailedAt = now;
      invoice.retryCount = 0;
      invoice.retryDays = await getRetryDays();
      invoice.nextRetryAt = retryDate(now, invoice.retryDays, 0);
      invoice.dunningStatus = "retrying";
    } else if (invoice.dunningStatus === "not_started") {
      invoice.dunningStatus = "retrying";
      invoice.retryDays ||= await getRetryDays();
      invoice.nextRetryAt = retryDate(now, invoice.retryDays, 0);
    }

    await invoice.save();

    const subscription = await Subscription.findOne({
      _id: invoice.subscription,
      user: req.userId
    });

    if (subscription && subscription.status === "active") {
      subscription.status = "past_due";
      await subscription.save();
    }

    return res.json({
      message:
        "Mock payment failed. Automatic dunning retries have been scheduled.",
      payment,
      invoice,
      subscriptionStatus: subscription
        ? subscription.status
        : null
    });
  } catch (error) {
    console.error("Payment attempt error:", error.message);

    return res.status(500).json({
      message: "Could not process payment attempt."
    });
  }
});

module.exports = router;
