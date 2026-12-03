const express = require("express");
const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { authenticate } = require("../middleware/auth");
const { paymentRisk } = require("../services/payment-risk");
const { reportPeriod, billingReport, invoiceReportActivity } = require("../services/billing-report");

const router = express.Router();
router.use(authenticate);

router.get("/", async (req, res) => {
  const user = new mongoose.Types.ObjectId(req.userId);
  const [subscriptions, invoices, failures] = await Promise.all([
    Subscription.aggregate([{ $match: { user, billingMode: { $ne: "demo" }, deletedAt: null } }, {
      $group: { _id: "$status", count: { $sum: 1 }, amountInPaise: { $sum: {
        $cond: [{ $eq: ["$billingInterval", "year"] },
          { $floor: { $add: [{ $divide: ["$priceInPaise", 12] }, 0.5] } }, "$priceInPaise"]
      } } }
    }]),
    Invoice.aggregate([
      { $match: { user, paymentProvider: { $ne: "mock" } } },
      { $lookup: { from: "payments", localField: "_id", foreignField: "invoice",
        pipeline: [{ $match: { provider: "mock" } }, { $limit: 1 }], as: "simulated" } },
      { $match: { simulated: { $size: 0 } } },
      { $group: { _id: null,
        outstandingCount: { $sum: { $cond: [{ $in: ["$status", ["open", "past_due"]] }, 1, 0] } },
        outstandingPaise: { $sum: { $cond: [{ $in: ["$status", ["open", "past_due"]] }, "$amountInPaise", 0] } },
        failedInvoices: { $sum: { $cond: [{ $ifNull: ["$firstFailedAt", false] }, 1, 0] } },
        recoveredInvoices: { $sum: { $cond: [{ $and: [{ $ifNull: ["$firstFailedAt", false] }, { $eq: ["$status", "paid"] }] }, 1, 0] } }
      } }
    ]),
    Payment.countDocuments({ user, provider: "stripe", status: "failed" })
  ]);
  const invoice = invoices[0];
  res.json({
    subscriptions: Object.fromEntries(subscriptions.map(row => [row._id, row.count])),
    stripeSandboxEnabled: Boolean(process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") &&
      process.env.STRIPE_WEBHOOK_SECRET && process.env.PUBLIC_APP_URL),
    monthlyTotalPaise: subscriptions.find(row => row._id === "active")?.amountInPaise || 0,
    outstandingCount: invoice?.outstandingCount || 0, outstandingPaise: invoice?.outstandingPaise || 0,
    failedPayments: failures, recoveredInvoices: invoice?.recoveredInvoices || 0, failedInvoices: invoice?.failedInvoices || 0,
    recoveryRate: invoice?.failedInvoices ? invoice.recoveredInvoices / invoice.failedInvoices : null
  });
});

router.get("/report", async (req, res) => {
  const period = reportPeriod(req.query);
  if (!period) return res.status(400).json({ message: "Choose a valid report period and environment." });
  res.json(await billingReport(req.userId, period));
});

router.get("/report/invoices/:id/activity", async (req, res) => {
  const { environment } = req.query;
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !["live", "sandbox"].includes(environment)) {
    return res.status(400).json({ message: "Choose a valid invoice and payment environment." });
  }
  const activity = await invoiceReportActivity(req.userId, req.params.id, environment);
  if (!activity) return res.status(404).json({ message: "Payment activity not found." });
  res.json(activity);
});

router.get("/subscriptions/:id/risk", async (req, res) => {
  const { environment } = req.query;
  if (environment !== undefined && !["live", "sandbox"].includes(environment)) {
    return res.status(400).json({ message: "Choose a valid payment environment." });
  }
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ message: "Invalid subscription ID." });
  const subscription = await Subscription.findOne({ _id: req.params.id, user: req.userId });
  if (!subscription) return res.status(404).json({ message: "Subscription not found." });
  if (subscription.billingMode === "external") {
    return res.json({ available: false, reason: "Payment history is managed by the streaming provider." });
  }
  if (subscription.status === "canceled") return res.json({ available: false, reason: "This subscription is canceled." });
  res.json(await paymentRisk(subscription, environment));
});


module.exports = router;
