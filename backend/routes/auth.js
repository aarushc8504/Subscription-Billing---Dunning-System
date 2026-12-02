const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { createHmac, randomInt, randomUUID } = require("node:crypto");
const AuthSession = require("../models/AuthSession");
const AuthThrottle = require("../models/AuthThrottle");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { publicUser, createAccount } = require("../services/accounts");
const { emailConfigured, sendEmail } = require("../services/email");

const router = express.Router();
const otpMinutes = 5;
const challengeMinutes = 15;
const maxGuesses = 5;
const resendDelay = 60;
const maxResends = 3;
const sessionSeconds = 86400;
const dummyHash = bcrypt.hashSync(randomUUID(), 12);

function digest(value) {
  return createHmac("sha256", process.env.JWT_SECRET).update(value).digest("hex");
}

function rateLimit(scope, max, minutes, key) {
  return async (req, res, next) => {
    const period = minutes * 60000;
    const boundary = (Math.floor(Date.now() / period) + 1) * period;
    const id = digest(JSON.stringify([scope, key(req), boundary]));
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(boundary) } };
    let bucket;
    try {
      bucket = await AuthThrottle.findByIdAndUpdate(id, update, { upsert: true, returnDocument: "after" });
    } catch (error) {
      if (error.code !== 11000) throw error;
      bucket = await AuthThrottle.findByIdAndUpdate(id, update, { returnDocument: "after" });
    }
    if (bucket.count > max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((boundary - Date.now()) / 1000))));
      return res.status(429).json({ message: "Too many attempts. Try again later." });
    }
    next();
  };
}

function otpFields(id, now) {
  const code = String(randomInt(1000000)).padStart(6, "0");
  return {
    code,
    fields: {
      "loginChallenge.digest": digest(`otp:${id}:${code}`),
      "loginChallenge.expiresAt": new Date(now.getTime() + otpMinutes * 60000),
      "loginChallenge.resendAfter": new Date(now.getTime() + resendDelay * 1000),
      "loginChallenge.ready": false
    }
  };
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

router.post("/register", rateLimit("registration", 10, 15, req => req.ip), async (req, res) => {
  const user = await createAccount(req.body);
  res.status(201).json({ message: "Account created. Sign in to continue.", user: publicUser(user) });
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
  const user = await User.findOneAndUpdate({ ...filter, "loginChallenge.digest": hash }, { $unset: { loginChallenge: 1 } });
  if (!user) {
    await User.updateOne({ ...filter, "loginChallenge.digest": { $ne: hash } }, { $inc: { "loginChallenge.guesses": 1 } });
    return res.status(401).json({ message: "The code is incorrect, expired, or already used." });
  }
  const session = await AuthSession.create({ user: user._id, expiresAt: new Date(Date.now() + sessionSeconds * 1000) });
  const token = jwt.sign({}, process.env.JWT_SECRET, {
    algorithm: "HS256", issuer: "ledger", audience: "ledger-session",
    subject: user.id, jwtid: session.id, expiresIn: sessionSeconds
  });
  res.json({ token, user: publicUser(user) });
  await sendFirstSignInWelcome(user).catch(() => console.warn("Could not update first sign-in welcome status."));
});

router.get("/session", authenticate, (req, res) => res.json({ user: publicUser(req.user) }));
router.post("/logout", authenticate, async (req, res) => {
  await AuthSession.deleteOne({ _id: req.sessionId, user: req.userId });
  res.sendStatus(204);
});

module.exports = router;
