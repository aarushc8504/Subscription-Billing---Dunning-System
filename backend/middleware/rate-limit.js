const { createHmac } = require("node:crypto");
const AuthThrottle = require("../models/AuthThrottle");

function digest(value) {
  return createHmac("sha256", process.env.JWT_SECRET).update(value).digest("hex");
}

function rateLimit(scope, max, minutes, key) {
  return async (req, res, next) => {
    const period = minutes * 60000;
    const boundary = (Math.floor(Date.now() / period) + 1) * period;
    const id = digest(JSON.stringify([scope, key(req, res), boundary]));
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

module.exports = { digest, rateLimit };
