const { createHash } = require("node:crypto");
const { SharedSplit, SharedSplitCycle } = require("../models/SharedSplit");
const Subscription = require("../models/Subscription");
const User = require("../models/User");
const { emailConfigured, sendEmail, sharedReminderEmail } = require("./email");
const { claimNotice, finishNotice } = require("./billing-notices");
const { followingBillingDate } = require("./automatic-invoices");

const day = 86400000;
const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const displayDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const formatMoney = paise => money.format(paise / 100);
const offsetDate = (key, days) => new Date(+new Date(key) + days * day).toISOString().slice(0, 10);
const cycleLimit = 8;
const active = ["active", "trialing"];

function splitShares(total, people) {
  const share = Math.floor(total / people);
  const remainder = total % people;
  return Array.from({ length: people }, (_, index) => share + Number(index < remainder));
}

async function ensureCycle(subscription, config) {
  if (!subscription.nextBillingDate || !Number.isSafeInteger(subscription.priceInPaise) ||
      subscription.priceInPaise < config.members.length + 1) return;
  const renewalOn = subscription.nextBillingDate.toISOString().slice(0, 10);
  const [ownerPaise, ...shares] = splitShares(subscription.priceInPaise, config.members.length + 1);
  const id = String(subscription._id) + "/" + renewalOn;
  const filter = { _id: id, user: subscription.user };
  try {
    await SharedSplitCycle.updateOne(filter, { $setOnInsert: {
      user: subscription.user, subscription: subscription._id, subscriptionName: subscription.name,
      billingInterval: subscription.billingInterval, autopay: subscription.autopayStatus === "on",
      renewalOn, dueOn: offsetDate(renewalOn, -config.daysBefore), totalPaise: subscription.priceInPaise,
      ownerPaise, paymentNote: config.paymentNote,
      members: config.members.map(({ name, email }, index) => ({ name, email, sharePaise: shares[index] }))
    } }, { upsert: true, timestamps: false });
  } catch (error) {
    if (error.code !== 11000 || !(await SharedSplitCycle.exists(filter))) throw error;
  }
}

function splitEmail(cycle, member, owner, phase) {
  const people = cycle.members.length + 1;
  const start = new Date(cycle.renewalOn);
  const end = followingBillingDate(start, cycle.billingInterval);
  const formatDate = value => displayDate.format(new Date(value));
  const share = formatMoney(member.sharePaise);
  const interval = cycle.billingInterval === "year" ? "yearly" : "monthly";
  const title = "Your " + cycle.subscriptionName + " share";
  return sharedReminderEmail({
    subject: title + " · " + share + (phase === "follow-up" ? " · Follow-up" : ""),
    replyTo: owner.email,
    title,
    greeting: "Hi " + member.name + ",",
    intro: phase === "follow-up"
      ? "A quick follow-up from " + owner.name + " about your shared " + cycle.subscriptionName + " plan."
      : owner.name + " is sharing the cost of " + cycle.subscriptionName + " with you. Here’s your share for this renewal.",
    summary: [
      ["Your share", share],
      ["Pay by", formatDate(cycle.dueOn) + " (IST)"],
      ["Plan covers", formatDate(start) + " to " + formatDate(end)],
      ["Full plan cost", formatMoney(cycle.totalPaise) + " · " + interval],
      ["Split among", people + " people, including " + owner.name]
    ],
    payment: "Please pay " + owner.name + " directly.",
    instructions: cycle.paymentNote,
    autopay: cycle.autopay && owner.name + " marked AutoPay as on, so the provider may charge them automatically.",
    reply: "Already paid, have a question, or want to stop reminders? Reply to this email so " + owner.name + " can update your record."
  });
}

async function processSharedSplitReminders(now = new Date()) {
  const today = ist.format(now);
  const lastWeek = offsetDate(today, -7);
  const soon = offsetDate(today, 14);
  for await (const config of SharedSplit.find({}).cursor()) {
    const subscription = await Subscription.findOne({
      _id: config._id, user: config.user, billingMode: "external", status: { $in: active }, deletedAt: null,
      nextBillingDate: { $gte: new Date(today), $lte: new Date(soon) }
    }).select("user name billingInterval autopayStatus nextBillingDate priceInPaise").lean();
    if (subscription) await ensureCycle(subscription, config);
  }
  if (!emailConfigured()) return;

  const dueCycles = SharedSplitCycle.find({ dueOn: { $gte: lastWeek, $lte: today }, members: { $elemMatch: { paidAt: null } } }).cursor();
  for await (const cycle of dueCycles) {
    const [config, subscription, owner] = await Promise.all([
      SharedSplit.findOne({ _id: cycle.subscription, user: cycle.user, reminders: true }).lean(),
      Subscription.exists({ _id: cycle.subscription, user: cycle.user, billingMode: "external",
        status: { $in: active }, deletedAt: null }),
      User.findById(cycle.user).select("name email").lean()
    ]);
    if (!config || !subscription || !owner) continue;
    const phase = today >= offsetDate(cycle.dueOn, 2) ? "follow-up" : "due";
    const recipients = new Set(config.members.map(member => member.email));
    for (const member of cycle.members) {
      if (member.paidAt || !recipients.has(member.email)) continue;
      const recipientKey = createHash("sha256").update(member.email).digest("hex");
      const id = "split/" + cycle.id + "/" + phase + "/" + recipientKey;
      const notice = await claimNotice(id, now);
      if (!notice) continue;
      const stillUnpaid = await SharedSplitCycle.exists({ _id: cycle._id, user: cycle.user,
        members: { $elemMatch: { email: member.email, paidAt: null } } });
      if (stillUnpaid) {
        const result = await sendEmail("split", member.email, splitEmail(cycle, member, owner, phase), id);
        await finishNotice(notice, result);
      }
    }
  }
}

module.exports = { active, cycleLimit, splitShares, splitEmail, ensureCycle, processSharedSplitReminders };
