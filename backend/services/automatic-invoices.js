const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Subscription = require("../models/Subscription");

function followingBillingDate(date, interval) {
  const month = date.getUTCMonth() + (interval === "year" ? 12 : 1);
  const year = date.getUTCFullYear();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

function coversSandboxRenewal(subscription, invoice) {
  const next = subscription?.nextBillingDate;
  return Boolean(subscription?.billingMode === "demo" && !subscription.deletedAt && subscription.status !== "canceled" &&
    !invoice.description?.startsWith("Sandbox demo · Proration - ") &&
    next && +invoice.billingPeriodStart === +next &&
    +invoice.billingPeriodEnd === +followingBillingDate(next, subscription.billingInterval));
}

async function generateAutomaticInvoices(now = new Date()) {
  const due = { autoInvoice: true, billingMode: "ledger", deletedAt: null,
    status: "active", nextBillingDate: { $type: "date", $lte: now } };
  for await (const candidate of Subscription.find(due).select("_id nextBillingDate").cursor()) {
    await mongoose.connection.transaction(async session => {
      const subscription = await Subscription.findOne({ ...due, _id: candidate.id,
        nextBillingDate: candidate.nextBillingDate }).session(session);
      if (!subscription) return;
      const billingPeriodStart = subscription.nextBillingDate;
      const billingPeriodEnd = followingBillingDate(billingPeriodStart, subscription.billingInterval);
      const period = { user: subscription.user, subscription: subscription._id, billingPeriodStart, billingPeriodEnd };
      await Invoice.updateOne(period, { $setOnInsert: {
        description: subscription.name + " subscription billing",
        amountInPaise: subscription.priceInPaise, currency: "INR", dueDate: billingPeriodStart, status: "open"
      } }, { upsert: true, session });
      subscription.currentPeriodStart = billingPeriodStart;
      subscription.nextBillingDate = billingPeriodEnd;
      await subscription.save({ session });
    });
  }
}

module.exports = { coversSandboxRenewal, followingBillingDate, generateAutomaticInvoices };
