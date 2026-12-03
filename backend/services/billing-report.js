const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Subscription = require("../models/Subscription");

const dayMs = 86400000;
const indiaOffset = 330 * 60000;
const dateKey = instant => new Date(+instant + indiaOffset).toISOString().slice(0, 10);
const paymentTime = payment => payment.occurredAt || payment.paidAt || payment.createdAt;

function reportPeriod(query, now = new Date()) {
  const [currentYear, currentMonth] = dateKey(now).split("-").map(Number);
  const { period = "month", environment = "live" } = query;
  const year = query.year === undefined ? currentYear : Number(query.year);
  const month = query.month === undefined ? currentMonth : Number(query.month);
  if (!["month", "year"].includes(period) || !["live", "sandbox"].includes(environment) ||
      (query.year !== undefined && (typeof query.year !== "string" || !/^\d{4}$/.test(query.year))) ||
      (query.month !== undefined && (typeof query.month !== "string" || !/^\d{1,2}$/.test(query.month))) ||
      year < 2000 || year > 9998 || month < 1 || month > 12) return null;
  const firstMonth = period === "month" ? month - 1 : 0;
  const start = new Date(Date.UTC(year, firstMonth, 1) - indiaOffset);
  const end = new Date(Date.UTC(year, period === "month" ? month : 12, 1) - indiaOffset);
  return { period, environment, year, month, start, end };
}

function rangeBuckets(range) {
  if (range.period === "year") {
    const format = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, month) => ({
      label: format.format(new Date(Date.UTC(range.year, month, 1))), amountInPaise: 0
    }));
  }
  const days = Math.round((range.end - range.start) / dayMs);
  return Array.from({ length: Math.ceil(days / 7) }, (_, index) => ({
    label: String(index * 7 + 1) + "–" + Math.min((index + 1) * 7, days), amountInPaise: 0
  }));
}

function summarizeReport(range, subscriptions, payments, openInvoices, now = new Date()) {
  const byId = new Map(subscriptions.map(sub => [String(sub._id), sub]));
  const ranked = new Map();
  const cards = new Map();
  const timeline = new Map();
  const trend = rangeBuckets(range);
  const totals = { spendPaise: 0, verifiedSpendPaise: 0, trackedSpendPaise: 0, succeeded: 0, failed: 0,
    recovered: 0, trackedPaid: 0, unknownTrackedAmounts: 0, unknownCards: 0, outstandingPaise: 0, outstandingCount: 0 };
  const startKey = dateKey(range.start);
  const endKey = dateKey(range.end);
  const today = dateKey(now);
  const attentionThrough = dateKey(new Date(+now + 30 * dayMs));
  const attention = [];
  const riskSubscriptions = [];

  function recordPaid(id, key, amount) {
    if (!ranked.has(id)) ranked.set(id, { id, name: byId.get(id)?.name || "Archived subscription",
      archived: !byId.has(id) || Boolean(byId.get(id).deletedAt), paidCount: 0, knownAmountCount: 0, amountInPaise: 0 });
    const sub = ranked.get(id);
    sub.paidCount++;
    if (!Number.isSafeInteger(amount) || amount < 0) return;
    sub.knownAmountCount++;
    const index = range.period === "year" ? Number(key.slice(5, 7)) - 1 : Math.floor((Number(key.slice(8, 10)) - 1) / 7);
    sub.amountInPaise += amount;
    totals.spendPaise += amount;
    trend[index].amountInPaise += amount;
  }

  for (const payment of payments) {
    const date = paymentTime(payment);
    if (!(date instanceof Date) || !Number.isFinite(+date) || date < range.start || date >= range.end || date > now) continue;
    if (payment.invoice && ["failed", "succeeded"].includes(payment.status)) {
      const id = String(payment.invoice);
      const sub = byId.get(String(payment.subscription));
      const previous = timeline.get(id);
      const outcome = payment.status === "failed" ? "failed" : payment.recovered ? "recovered" : "paid";
      if (!previous || date > previous.date || (+date === +previous.date && previous.outcome === "failed")) {
        timeline.set(id, { id, invoiceId: id, name: sub?.name || payment.description || "Archived subscription",
          date, amountInPaise: payment.amountInPaise, outcome });
      }
    }
    if (payment.status === "failed") {
      totals.failed++;
      continue;
    }
    if (payment.status !== "succeeded") continue;
    totals.succeeded++;
    if (payment.recovered) totals.recovered++;
    recordPaid(String(payment.subscription), dateKey(date), payment.amountInPaise);
    if (Number.isSafeInteger(payment.amountInPaise) && payment.amountInPaise >= 0) {
      totals.verifiedSpendPaise += payment.amountInPaise;
    }
    if (!payment.cardKey || !/^\d{4}$/.test(payment.cardLast4 || "")) {
      totals.unknownCards++;
      continue;
    }
    if (!cards.has(payment.cardKey)) cards.set(payment.cardKey, { brand: payment.cardBrand || "card", last4: payment.cardLast4, count: 0 });
    cards.get(payment.cardKey).count++;
  }

  for (const sub of subscriptions) {
    const id = String(sub._id);
    if (range.environment === "live" && sub.billingMode === "external") {
      for (const checkIn of sub.renewalCheckIns || []) {
        const key = checkIn.paidOn;
        if (checkIn.response !== "paid" || typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key) ||
            key < startKey || key >= endKey || key > today) continue;
        const paidOn = new Date(key);
        if (!Number.isFinite(+paidOn) || paidOn.toISOString().slice(0, 10) !== key) continue;
        totals.trackedPaid++;
        if (Number.isSafeInteger(checkIn.amountInPaise) && checkIn.amountInPaise >= 0) totals.trackedSpendPaise += checkIn.amountInPaise;
        else totals.unknownTrackedAmounts++;
        recordPaid(id, key, checkIn.amountInPaise);
        const entryId = id + "/" + (checkIn.dueOn || checkIn._id || key);
        timeline.set(entryId, { id: entryId, name: sub.name, date: paidOn, dateOnly: true,
          subscriptionId: sub.deletedAt ? null : id, amountInPaise: checkIn.amountInPaise ?? null, outcome: "paid" });
      }
    }
    if (sub.deletedAt || sub.status === "canceled" || (range.environment === "live" && sub.billingMode === "demo") ||
        (range.environment === "sandbox" && sub.billingMode === "external")) continue;
    const date = sub.nextBillingDate?.toISOString().slice(0, 10) || null;
    if (sub.billingMode !== "external") riskSubscriptions.push({ id, name: sub.name, date });
    if (date && date <= attentionThrough) {
      attention.push({ id, subscriptionId: id, name: sub.name, date, type: date < today ? "Overdue renewal" : "Upcoming renewal" });
    }
  }

  for (const invoice of openInvoices) {
    const id = String(invoice.subscription);
    const sub = byId.get(id);
    const sandbox = sub?.billingMode === "demo" || invoice.paymentEnvironment === "sandbox" || Boolean(invoice.stripeCheckout?.key);
    if (sandbox !== (range.environment === "sandbox")) continue;
    if (!invoice.dueDate) continue;
    const due = invoice.dueDate.toISOString().slice(0, 10);
    if (due >= startKey && due < endKey) {
      totals.outstandingCount++;
      totals.outstandingPaise += invoice.amountInPaise || 0;
    }
    const date = invoice.nextRetryAt ? dateKey(invoice.nextRetryAt) : due;
    if (date <= attentionThrough) {
      attention.push({ id: String(invoice._id), subscriptionId: id, name: sub?.name || invoice.description, date,
        archived: !sub || Boolean(sub.deletedAt),
        type: invoice.nextRetryAt ? "Scheduled retry" : invoice.firstFailedAt ? "Failed payment" : "Unpaid invoice" });
    }
  }
  return {
    period: range.period, environment: range.environment, year: range.year, month: range.month,
    totals, trend,
    timeline: [...timeline.values()].sort((a, b) => b.date - a.date || a.id.localeCompare(b.id)),
    subscriptions: [...ranked.values()],
    cards: [...cards.values()].sort((a, b) => b.count - a.count || a.last4.localeCompare(b.last4)),
    attention: attention.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8),
    riskSubscriptions: riskSubscriptions.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.name.localeCompare(b.name))
  };
}

async function billingReport(userId, range) {
  const user = new mongoose.Types.ObjectId(userId);
  const dates = { $gte: range.start, $lt: range.end };
  const [subscriptions, payments, openInvoices] = await Promise.all([
    Subscription.find({ user }).select("name billingMode status deletedAt nextBillingDate renewalCheckIns").lean(),
    Payment.aggregate([
      { $match: { user, provider: "stripe", environment: range.environment, $or: [
        { occurredAt: dates }, { occurredAt: null, paidAt: dates }, { occurredAt: null, paidAt: null, createdAt: dates }
      ] } },
      { $lookup: { from: "invoices", localField: "invoice", foreignField: "_id",
        pipeline: [{ $match: { user } }, { $project: { subscription: 1, firstFailedAt: 1, description: 1 } }], as: "invoiceRecord" } },
      { $unwind: "$invoiceRecord" },
      { $project: { invoice: 1, subscription: "$invoiceRecord.subscription", description: "$invoiceRecord.description",
        recovered: { $ne: [{ $ifNull: ["$invoiceRecord.firstFailedAt", null] }, null] },
        amountInPaise: 1, occurredAt: 1, paidAt: 1, createdAt: 1, status: 1, cardKey: 1, cardBrand: 1, cardLast4: 1 } }
    ]),
    Invoice.find({ user, status: { $in: ["open", "past_due"] }, paymentProvider: { $ne: "mock" } })
      .select("subscription description dueDate amountInPaise firstFailedAt nextRetryAt paymentEnvironment stripeCheckout.key").lean()
  ]);
  return summarizeReport(range, subscriptions, payments, openInvoices);
}

async function invoiceReportActivity(user, id, environment, now = new Date()) {
  const invoice = await Invoice.findOne({ _id: id, user })
    .select("firstFailedAt nextRetryAt dunningStatus paymentEnvironment").lean();
  if (!invoice) return null;
  const payments = await Payment.find({ user, invoice: id, provider: "stripe", environment }).select(
    "status attemptKind amountInPaise occurredAt paidAt createdAt"
  ).lean();
  const attempts = payments.flatMap(payment => {
    const date = paymentTime(payment);
    return date instanceof Date && Number.isFinite(+date) && date <= now ?
      [{ id: String(payment._id), date, status: payment.status, kind: payment.attemptKind, amountInPaise: payment.amountInPaise }] : [];
  }).sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));
  if (!attempts.length) return null;
  const success = attempts.find(item => item.status === "succeeded");
  const wasFailed = attempts.some(item => item.status === "failed" && item.date <= success?.date) ||
    (invoice.paymentEnvironment === environment && invoice.firstFailedAt && invoice.firstFailedAt <= success?.date);
  const outcome = success ? (wasFailed ? "recovered" : "paid") : "failed";
  const retry = !success && invoice.paymentEnvironment === environment ?
    { date: invoice.nextRetryAt ?? null, status: invoice.dunningStatus } : null;
  return { attempts, outcome, retry };
}

module.exports = { reportPeriod, billingReport, summarizeReport, invoiceReportActivity };
