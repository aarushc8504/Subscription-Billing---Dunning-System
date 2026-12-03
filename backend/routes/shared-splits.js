const express = require("express");
const mongoose = require("mongoose");
const { authenticate } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rate-limit");
const { SharedSplit, SharedSplitCycle } = require("../models/SharedSplit");
const Subscription = require("../models/Subscription");
const { active, cycleLimit, ensureCycle } = require("../services/shared-splits");

const router = express.Router();
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
router.use(authenticate);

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
  }, paid ? { $set: { "members.$.paidAt": new Date() } } : { $unset: { "members.$.paidAt": 1 } });
  if (!update.matchedCount) return res.status(404).json({ message: "Member or renewal not found." });
  res.json(await getSplit(req.params.id, req.userId));
});

module.exports = router;
