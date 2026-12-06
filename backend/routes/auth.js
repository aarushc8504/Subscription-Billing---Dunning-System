const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { randomInt, randomUUID } = require("node:crypto");
const AuthSession = require("../models/AuthSession");
const PendingRegistration = require("../models/PendingRegistration");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { digest, rateLimit } = require("../middleware/rate-limit");
const { publicUser, accountCredentials, hashNewPassword } = require("../services/accounts");
const { emailConfigured, sendEmail } = require("../services/email");

const router = express.Router();
const otpMinutes = 5;
const challengeMinutes = 15;
const maxGuesses = 5;
const resendDelay = 60;
const maxResends = 3;
const sessionSeconds = 86400;
const dummyHash = bcrypt.hashSync(randomUUID(), 12);

function codeFields(scope, id, now) {
  const code = String(randomInt(1000000)).padStart(6, "0");
  return {
    code,
    fields: {
      digest: digest(`${scope}:${id}:${code}`),
      expiresAt: new Date(now.getTime() + otpMinutes * 60000),
      resendAfter: new Date(now.getTime() + resendDelay * 1000),
      ready: false
    }
  };
}

function otpFields(id, now) {
  const { code, fields } = codeFields("otp", id, now);
  return { code, fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => ["loginChallenge." + key, value])) };
}

async function sendChallenge(res, user, id, code) {
  const result = await sendEmail("otp", user.email, { code, minutes: otpMinutes });
  const current = {
    _id: user._id, email: user.email, "loginChallenge.id": id,
    "loginChallenge.digest": digest(`otp:${id}:${code}`)
  };
  if (result.status !== "accepted") {
    return res.status(503).json({ challengeId: id, message: "The email provider could not accept your code. Try resending in one minute." });
  }
  const update = await User.updateOne(current, { $set: { "loginChallenge.ready": true } });
  if (!update.matchedCount) return res.status(409).json({ message: "This sign-in was replaced. Sign in again." });
  return res.json({ challengeId: id, expiresIn: otpMinutes * 60, resendAfter: resendDelay });
}

async function sendRegistrationCode(res, pending, code, hash) {
  const result = await sendEmail("registrationOtp", pending._id, { code, minutes: otpMinutes });
  const challengeId = pending.challengeId;
  if (result.status !== "accepted") {
    return res.status(503).json({ challengeId, resendAfter: resendDelay, message: "The email provider could not accept your registration code. Try resending in one minute." });
  }
  const update = await PendingRegistration.updateOne({ _id: pending._id, challengeId, digest: hash }, { $set: { ready: true } });
  if (!update.matchedCount) return res.status(409).json({ message: "This registration was replaced. Start sign-up again." });
  res.status(202).json({ challengeId, expiresIn: otpMinutes * 60, resendAfter: resendDelay });
}

router.post("/register", rateLimit("registration", 10, 15, req => req.ip),
  rateLimit("registration-email", 5, 15, req => String(req.body?.email || "").trim().toLowerCase()), async (req, res) => {
    const { email, ...account } = await accountCredentials(req.body, { publicRegistration: true });
    if (await User.exists({ email })) return res.status(409).json({ message: "An account with this email already exists. Sign in to continue." });
    const now = new Date();
    const challengeId = randomUUID();
    const { code, fields } = codeFields("registration-otp", challengeId, now);
    let pending;
    try {
      pending = await PendingRegistration.findOneAndUpdate({
        _id: email, resendAfter: { $lte: now }
      }, { $set: { ...account, ...fields, challengeId, guesses: 0, resends: 0, deadline: new Date(+now + challengeMinutes * 60000) } },
      { upsert: true, returnDocument: "after" });
    } catch (error) {
      if (error.code !== 11000) throw error;
      return res.status(429).json({ message: "Wait one minute before starting another registration, or enter the code you already received." });
    }
    return sendRegistrationCode(res, pending, code, fields.digest);
});

async function sendFirstSignInWelcome(user) {
  if (!user.welcomeEmailPending || !emailConfigured()) return;
  const now = new Date();
  const lease = new Date(+now + 60000);
  const claimed = await User.updateOne({ _id: user._id, welcomeEmailPending: true, $or: [
    { welcomeEmailLeaseUntil: { $exists: false } }, { welcomeEmailLeaseUntil: { $lte: now } }
  ] }, { $set: { welcomeEmailLeaseUntil: lease } });
  if (!claimed.modifiedCount) return;
  const { status } = await sendEmail("welcome", user.email, { name: user.name }, `welcome/${user.id}`);
  await User.updateOne({ _id: user._id, welcomeEmailLeaseUntil: lease }, {
    $unset: { welcomeEmailLeaseUntil: 1, ...(status === "accepted" && { welcomeEmailPending: 1 }) }
  });
}

async function startSession(user, databaseSession) {
  const [session] = await AuthSession.create([{ user: user._id, expiresAt: new Date(Date.now() + sessionSeconds * 1000) }], { session: databaseSession });
  const token = jwt.sign({ verifiedEmail: user.email, authVersion: user.authVersion || null }, process.env.JWT_SECRET, {
    algorithm: "HS256", issuer: "ledger", audience: "ledger-session",
    subject: user.id, jwtid: session.id, expiresIn: sessionSeconds
  });
  return { token, user: publicUser(user) };
}

router.post("/login",
  rateLimit("password-ip", 30, 15, req => req.ip),
  rateLimit("password-account", 10, 15, req => String(req.body?.email || "").trim().toLowerCase()),
  async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || email.length > 254 || !email.trim() ||
        typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ message: "Enter your email and password." });
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() }).select("+password");
    const valid = await bcrypt.compare(password, user?.password || dummyHash);
    if (!user || !valid) return res.status(401).json({ message: "Invalid email or password." });

    const now = new Date();
    const id = randomUUID();
    const { code, fields } = otpFields(id, now);
    const challenge = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key.split(".")[1], value]));
    Object.assign(challenge, { id, guesses: 0, resends: 0, deadline: new Date(now.getTime() + challengeMinutes * 60000) });
    const saved = await User.findOneAndUpdate({
      _id: user._id, email: user.email, password: user.password,
      $or: [{ "loginChallenge.resendAfter": { $exists: false } }, { "loginChallenge.resendAfter": { $lte: now } }]
    }, { $set: { loginChallenge: challenge } });
    if (!saved) return res.status(429).json({ message: "Wait one minute before requesting another sign-in code." });
    return sendChallenge(res, user, id, code);
  }
);

function validChallenge(id) {
  return typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
}

const resetEmailKey = req => typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";

router.post("/password-reset",
  rateLimit("reset-request-ip", 20, 15, req => req.ip),
  rateLimit("reset-request-email", 5, 15, resetEmailKey), async (req, res) => {
    const email = resetEmailKey(req);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (!emailConfigured()) return res.status(503).json({ message: "Password reset email is temporarily unavailable." });
    const now = new Date();
    const challengeId = randomUUID();
    const { code, fields } = codeFields("password-reset", challengeId, now);
    const user = await User.findOneAndUpdate({
      email, recoveryEmailPending: { $ne: true },
      $or: [{ "resetChallenge.resendAfter": { $exists: false } }, { "resetChallenge.resendAfter": { $lte: now } }]
    }, { $set: { resetChallenge: { ...fields, id: challengeId, guesses: 0 } } });
    res.status(202).json({ challengeId, resendAfter: resendDelay });
    if (!user) return;
    const result = await sendEmail("resetOtp", email, { code, minutes: otpMinutes });
    if (result.status === "accepted") {
      await User.updateOne({ _id: user._id, email, "resetChallenge.id": challengeId },
        { $set: { "resetChallenge.ready": true } });
    }
  });

router.post("/password-reset/confirm",
  rateLimit("reset-verify-ip", 40, 15, req => req.ip), async (req, res) => {
    const { challengeId, code } = req.body || {};
    if (!validChallenge(challengeId) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ message: "Enter the six-digit password reset code." });
    }
    const eligible = {
      email: resetEmailKey(req), "resetChallenge.id": challengeId, "resetChallenge.ready": true,
      "resetChallenge.expiresAt": { $gt: new Date() }, "resetChallenge.guesses": { $lt: maxGuesses }
    };
    const hash = digest(`password-reset:${challengeId}:${code}`);
    const match = { ...eligible, "resetChallenge.digest": hash };
    const invalid = () => res.status(401).json({ message: "The code is incorrect, expired, or already used." });
    if (!await User.exists(match)) {
      await User.updateOne({ ...eligible, "resetChallenge.digest": { $ne: hash } }, { $inc: { "resetChallenge.guesses": 1 } });
      return invalid();
    }
    const password = await hashNewPassword(req.body);
    match["resetChallenge.expiresAt"] = { $gt: new Date() };
    const update = await User.updateOne(match, {
      $set: { password, authVersion: randomUUID() },
      $unset: { loginChallenge: 1, resetChallenge: 1 }
    });
    if (!update.modifiedCount) return invalid();
    res.sendStatus(204);
  });

router.post("/register/resend", rateLimit("registration-resend", 20, 15, req => req.ip), async (req, res) => {
  const { challengeId } = req.body || {};
  if (!validChallenge(challengeId)) return res.status(400).json({ message: "Start registration again." });
  const now = new Date();
  const eligible = { challengeId, deadline: { $gt: now }, guesses: { $lt: maxGuesses },
    resends: { $lt: maxResends }, resendAfter: { $lte: now } };
  const previous = await PendingRegistration.findOne(eligible).select("+digest");
  if (!previous) return res.status(429).json({ message: "Wait one minute between requests. If the code expired or reached its limit, start registration again." });
  let next = codeFields("registration-otp", challengeId, now);
  while (next.fields.digest === previous.digest) next = codeFields("registration-otp", challengeId, now);
  const pending = await PendingRegistration.findOneAndUpdate({ ...eligible, _id: previous._id, digest: previous.digest },
    { $set: next.fields, $inc: { resends: 1 } }, { returnDocument: "after" });
  if (!pending) return res.status(429).json({ message: "Wait one minute before requesting another registration code." });
  return sendRegistrationCode(res, pending, next.code, next.fields.digest);
});

router.post("/register/verify", rateLimit("registration-verify", 50, 15, req => req.ip), async (req, res) => {
  const { challengeId, code } = req.body || {};
  if (!validChallenge(challengeId) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ message: "Enter the six-digit registration code." });
  }
  const now = new Date();
  const eligible = { challengeId, ready: true, deadline: { $gt: now }, expiresAt: { $gt: now }, guesses: { $lt: maxGuesses } };
  const hash = digest(`registration-otp:${challengeId}:${code}`);
  const result = await mongoose.connection.transaction(async session => {
    const pending = await PendingRegistration.findOneAndDelete({ ...eligible, digest: hash }, { session }).select("+password");
    if (!pending) return null;
    const [user] = await User.create([{
      email: pending._id, name: pending.name, phone: pending.phone, password: pending.password,
      role: "user", welcomeEmailPending: true
    }], { session });
    return { user, auth: await startSession(user, session) };
  });
  if (!result) {
    await PendingRegistration.updateOne({ ...eligible, digest: { $ne: hash } }, { $inc: { guesses: 1 } });
    return res.status(401).json({ message: "The code is incorrect, expired, or already used." });
  }
  res.status(201).json(result.auth);
  await sendFirstSignInWelcome(result.user).catch(() => console.warn("Could not update first sign-in welcome status."));
});

router.post("/resend-otp", rateLimit("resend-ip", 20, 15, req => req.ip), async (req, res) => {
  const { challengeId } = req.body || {};
  if (!validChallenge(challengeId)) return res.status(400).json({ message: "Start a new sign-in." });
  const now = new Date();
  const eligible = {
    "loginChallenge.id": challengeId,
    "loginChallenge.deadline": { $gt: now },
    "loginChallenge.guesses": { $lt: maxGuesses },
    "loginChallenge.resends": { $lt: maxResends },
    "loginChallenge.resendAfter": { $lte: now }
  };
  const previous = await User.findOne(eligible).select("+loginChallenge");
  if (!previous) return res.status(429).json({ message: "Wait one minute between requests. If the challenge expired or reached its limit, sign in again." });
  let nextCode = otpFields(challengeId, now);
  while (nextCode.fields["loginChallenge.digest"] === previous.loginChallenge.digest) {
    nextCode = otpFields(challengeId, now);
  }
  const user = await User.findOneAndUpdate({
    ...eligible, _id: previous._id, "loginChallenge.digest": previous.loginChallenge.digest
  }, { $set: nextCode.fields, $inc: { "loginChallenge.resends": 1 } });
  if (!user) return res.status(429).json({ message: "Wait one minute between requests. If the challenge expired or reached its limit, sign in again." });
  return sendChallenge(res, user, challengeId, nextCode.code);
});

router.post("/verify-otp", rateLimit("verify-ip", 50, 15, req => req.ip), async (req, res) => {
  const { challengeId, code } = req.body || {};
  if (!validChallenge(challengeId) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ message: "Enter the six-digit code." });
  }
  const now = new Date();
  const filter = {
    "loginChallenge.id": challengeId,
    "loginChallenge.ready": true,
    "loginChallenge.expiresAt": { $gt: now },
    "loginChallenge.deadline": { $gt: now },
    "loginChallenge.guesses": { $lt: maxGuesses }
  };
  const hash = digest(`otp:${challengeId}:${code}`);
  const user = await User.findOneAndUpdate({ ...filter, "loginChallenge.digest": hash },
    { $unset: { loginChallenge: 1, recoveryEmailPending: 1 } });
  if (!user) {
    await User.updateOne({ ...filter, "loginChallenge.digest": { $ne: hash } }, { $inc: { "loginChallenge.guesses": 1 } });
    return res.status(401).json({ message: "The code is incorrect, expired, or already used." });
  }
  res.json(await startSession(user));
  await sendFirstSignInWelcome(user).catch(() => console.warn("Could not update first sign-in welcome status."));
});

router.get("/session", authenticate, (req, res) => res.json({ user: publicUser(req.user) }));
router.post("/logout", authenticate, async (req, res) => {
  await AuthSession.deleteOne({ _id: req.sessionId, user: req.userId });
  res.sendStatus(204);
});

module.exports = router;
