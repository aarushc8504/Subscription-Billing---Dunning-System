const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const BillingSettings = require("../models/BillingSettings");
const Subscription = require("../models/Subscription");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const { authenticate, requireAdmin } = require("../middleware/auth");
const { accountFields, createAccount, publicUser } = require("../services/accounts");
const { sendEmail } = require("../services/email");
const { defaultTemplates, validateTemplates } = require("../services/billing-notices");
const { defaultRetryDays, validateRetryDays } = require("../services/retry-policy");

const router = express.Router();
router.use(authenticate, requireAdmin);

router.get("/settings", async (req, res) => {
  const settings = await BillingSettings.findById("global");
  res.json({
    retryDays: settings?.retryDays || defaultRetryDays,
    templates: { ...defaultTemplates, ...Object.fromEntries(settings?.templates || []) }
  });
});

router.put("/settings", async (req, res) => {
  const { retryDays, templates } = req.body || {};
  if (!validateRetryDays(retryDays)) {
    return res.status(400).json({ message: "Set 1 to 10 increasing retry days between 1 and 90." });
  }
  if (!validateTemplates(templates)) {
    return res.status(400).json({ message: "Complete each template using supported fields. Keep {{advice}} in both message bodies." });
  }
  await BillingSettings.updateOne({ _id: "global" }, { $set: { retryDays, templates } }, {
    upsert: true, runValidators: true
  });
  res.json({ retryDays, templates });
});

router.get("/users", async (req, res) => {
  const { q = "", role = "", page = "1" } = req.query;
  if (typeof q !== "string" || q.length > 100 || !["", "user", "admin"].includes(role) ||
      typeof page !== "string" || !/^0*[1-9]\d{0,4}$/.test(page) || page.length > 5) {
    return res.status(400).json({ message: "Invalid search, role, or page." });
  }
  const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = {};
  if (escaped) filter.$or = [{ name: new RegExp(escaped, "i") }, { email: new RegExp(escaped, "i") }];
  if (role) filter.role = role === "user" ? { $in: ["user", null] } : "admin";
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * 25).limit(25),
    User.countDocuments(filter)
  ]);
  res.json({ users: users.map(publicUser), total, page: Number(page), pageSize: 25 });
});

router.post("/users", async (req, res) => {
  const user = await createAccount(req.body);
  const { status } = await sendEmail("welcome", user.email, { name: user.name }, `welcome/${user.id}`);
  res.status(201).json({ user: publicUser(user), welcomeEmail: status });
});

router.param("id", (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: "Invalid account ID." });
  next();
});

router.get("/users/:id", async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ message: "Account not found." });
  const filter = { user: user._id };
  const [subscriptions, invoices, paymentAttempts] = await Promise.all([
    Subscription.countDocuments(filter), Invoice.countDocuments(filter), Payment.countDocuments(filter)
  ]);
  res.json({ user: publicUser(user), counts: { subscriptions, invoices, paymentAttempts } });
});

router.patch("/users/:id", async (req, res) => {
  const fields = accountFields(req.body);
  const user = await User.findByIdAndUpdate(req.params.id, { $set: fields, $unset: { loginChallenge: 1, resetChallenge: 1 } }, {
    returnDocument: "after", runValidators: true
  });
  if (!user) return res.status(404).json({ message: "Account not found." });
  res.json({ user: publicUser(user) });
});

router.delete("/users/:id", async (req, res) => {
  if (req.params.id.toLowerCase() === req.userId) {
    return res.status(409).json({ message: "You cannot delete your current administrator account." });
  }
  if (typeof req.body?.confirmEmail !== "string") {
    return res.status(400).json({ message: "Enter the account email to confirm deletion." });
  }
  await BillingSettings.updateOne({ _id: "global" }, { $setOnInsert: { adminRevision: 0 } }, { upsert: true });
  const outcome = await mongoose.connection.transaction(async session => {
    // Serialize deletions to prevent two administrators from deleting one another.
    await BillingSettings.updateOne({ _id: "global" }, { $inc: { adminRevision: 1 } }, { session });
    const [actor, target] = [
      await User.exists({ _id: req.userId, role: "admin" }).session(session),
      await User.findById(req.params.id).session(session)
    ];
    if (!actor) return [403, "Administrator access is required."];
    if (!target) return [404, "Account not found."];
    if (target.email !== req.body.confirmEmail.trim().toLowerCase()) {
      return [400, "The confirmation email does not match."];
    }
    if (target.role === "admin" && await User.countDocuments({ role: "admin" }).session(session) <= 1) {
      return [409, "The last administrator cannot be deleted."];
    }
    await AuthSession.deleteMany({ user: target._id }, { session });
    await target.deleteOne({ session });
    return null;
  });
  if (outcome) return res.status(outcome[0]).json({ message: outcome[1] });
  res.sendStatus(204);
});

module.exports = router;
