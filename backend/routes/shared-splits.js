const express = require("express");
const mongoose = require("mongoose");
const { authenticate } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rate-limit");
const { SharedSplit, SharedSplitCycle } = require("../models/SharedSplit");
const Subscription = require("../models/Subscription");
const User = require("../models/User");
const { active, cycleLimit, ensureCycle } = require("../services/shared-splits");
const { followingBillingDate } = require("../services/automatic-invoices");

const router = express.Router();
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
router.use(authenticate);

function requireVerifiedEmail(req, res, next) {
  if (!req.verifiedEmail) {
    return res.status(403).json({ message: "Sign out and sign in with your email code to view bills shared with you." });
  }
  next();
}

router.get("/incoming", requireVerifiedEmail, async (req, res) => {
  const email = req.verifiedEmail.toLowerCase();
  const memberships = { "members.email": email, user: { $ne: req.userId } };
  const [cycles, configs] = await Promise.all([
    SharedSplitCycle.find(memberships).sort({ renewalOn: -1, _id: 1 }).limit(100)
      .select("user subscription subscriptionName billingInterval renewalOn dueOn paymentNote")
      .select({ members: { $elemMatch: { email } } }).lean(),
    SharedSplit.find(memberships).select("_id user").lean()
  ]);
  const subscriptions = await Subscription.find({
    _id: { $in: configs.map(config => config._id) },
    status: { $in: active }, billingMode: "external", deletedAt: null
  }).select("user name nextBillingDate").lean();
  const configOwners = new Map(configs.map(config => [String(config._id), String(config.user)]));
  const allocated = new Set(cycles.map(cycle => cycle._id));
  const waiting = subscriptions.filter(sub => {
    const currentCycle = sub.nextBillingDate?.toISOString().slice(0, 10);
    return configOwners.get(String(sub._id)) === String(sub.user) &&
      currentCycle && !allocated.has(sub._id + "/" + currentCycle);
  });
  const ownerIds = [...new Set([...cycles, ...waiting].map(item => String(item.user)))];
  const owners = new Map((await User.find({ _id: { $in: ownerIds } }).select("name").lean())
    .map(owner => [String(owner._id), owner.name]));

  res.set("Cache-Control", "no-store");
  res.json({
    shares: cycles.flatMap(cycle => {
      const member = cycle.members?.[0];
      const ownerName = owners.get(String(cycle.user));
      if (!member || !ownerName) return [];
      return [{
        id: cycle._id, subscriptionName: cycle.subscriptionName, ownerName,
        startsOn: cycle.renewalOn,
        endsOn: followingBillingDate(new Date(cycle.renewalOn), cycle.billingInterval).toISOString().slice(0, 10),
        dueOn: cycle.dueOn, sharePaise: member.sharePaise, paymentNote: cycle.paymentNote,
        status: member.paidAt ? "paid" : member.reportedPaidAt ? "reported" : "unpaid"
      }];
    }),
    waiting: waiting.flatMap(sub => {
      const ownerName = owners.get(String(sub.user));
      return ownerName ? [{ id: sub._id, subscriptionName: sub.name, ownerName }] : [];
    })
  });
});

router.post("/incoming/report-payment", requireVerifiedEmail,
  rateLimit("shared-split-payment-report", 30, 15, req => req.userId), async (req, res) => {
    const { id } = req.body || {};
    if (typeof id !== "string" || !/^[a-f\d]{24}\/\d{4}-\d{2}-\d{2}$/i.test(id)) {
      return res.status(400).json({ message: "Choose a valid shared bill." });
    }
    const member = { email: req.verifiedEmail.toLowerCase() };
    const cycle = { _id: id, user: { $ne: req.userId } };
    const updated = await SharedSplitCycle.updateOne({
      ...cycle, members: { $elemMatch: { ...member, paidAt: null, reportedPaidAt: null } }
    }, { $set: { "members.$.reportedPaidAt": new Date() } });
    if (!updated.matchedCount && !(await SharedSplitCycle.exists({ ...cycle, members: { $elemMatch: member } }))) {
      return res.status(404).json({ message: "Shared bill not found." });
    }
    res.sendStatus(204);
  });

router.param("id", async (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: "Invalid subscription ID." });
  const subscription = await Subscription.findOne({ _id: id, user: req.userId, billingMode: "external", deletedAt: null }).lean();
  if (!subscription) return res.status(404).json({ message: "Tracked subscription not found." });
  res.locals.subscription = subscription;
  next();
});

async function getSplit(subscription, user) {
  const [config, cycles] = await Promise.all([
    SharedSplit.findOne({ _id: subscription, user }).select("-user -__v").lean(),
    SharedSplitCycle.find({ subscription, user }).sort({ renewalOn: -1 }).limit(cycleLimit).select("-user -__v").lean()
  ]);
  return { config, cycles };
}

router.get("/:id", async (req, res) => {
  res.json(await getSplit(req.params.id, req.userId));
});

router.put("/:id", rateLimit("shared-split-settings", 10, 15, req => req.userId), async (req, res) => {
  const { members, daysBefore, paymentNote = "", reminders } = req.body || {};
  const subscription = res.locals.subscription;
  if (!active.includes(subscription.status) || !subscription.nextBillingDate) {
    return res.status(409).json({ message: "Choose an active tracked subscription with a renewal date." });
  }
  if (!Array.isArray(members) || members.length < 1 || members.length > 9 ||
      !Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 14 ||
      typeof paymentNote !== "string" || paymentNote.trim().length > 500 || typeof reminders !== "boolean") {
    return res.status(400).json({ message: "Add 1–9 friends, set the due date up to 14 days before renewal, and use up to 500 characters for payment instructions." });
  }
  if (subscription.priceInPaise < members.length + 1) {
    return res.status(400).json({ message: "The subscription price is too small to divide among this many people." });
  }
  const entries = members.map(member => ({
    name: typeof member?.name === "string" ? member.name.trim() : "",
    email: typeof member?.email === "string" ? member.email.trim().toLowerCase() : ""
  }));
  const addresses = new Set([req.user.email.toLowerCase()]);
  for (const { name, email } of entries) {
    if (!name || name.length > 80 || /[\r\n]/.test(name) ||
        email.length > 254 || !emailPattern.test(email) || addresses.has(email)) {
      return res.status(400).json({ message: "Use a name and a unique email for each friend. Your own email is already included." });
    }
    addresses.add(email);
  }
  const config = await SharedSplit.findOneAndUpdate({ _id: subscription._id, user: req.userId }, {
    $set: { members: entries, daysBefore, paymentNote: paymentNote.trim(), reminders }
  }, { upsert: true, returnDocument: "after" });
  await ensureCycle(subscription, config);
  res.json(await getSplit(req.params.id, req.userId));
});

router.patch("/:id/reminders", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ message: "Choose whether reminders are enabled." });
  const update = await SharedSplit.updateOne({ _id: req.params.id, user: req.userId }, { $set: { reminders: req.body.enabled } });
  if (!update.matchedCount) return res.status(404).json({ message: "Shared split not found." });
  res.json(await getSplit(req.params.id, req.userId));
});

router.patch("/:id/cycles/:date/payments", async (req, res) => {
  const { email, paid } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.date) ||
      typeof email !== "string" || email.length > 254 || !emailPattern.test(email) || typeof paid !== "boolean") {
    return res.status(400).json({ message: "Choose a renewal and payment status for a member." });
  }
  const update = await SharedSplitCycle.updateOne({
    _id: req.params.id + "/" + req.params.date, user: req.userId, "members.email": email.toLowerCase()
  }, {
    ...(paid ? { $set: { "members.$.paidAt": new Date() } } : {}),
    $unset: paid ? { "members.$.reportedPaidAt": 1 } : { "members.$.reportedPaidAt": 1, "members.$.paidAt": 1 }
  });
  if (!update.matchedCount) return res.status(404).json({ message: "Member or renewal not found." });
  res.json(await getSplit(req.params.id, req.userId));
});

module.exports = router;
