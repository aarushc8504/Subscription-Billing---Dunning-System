const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const AuthSession = require("../models/AuthSession");
const User = require("../models/User");

async function authenticate(req, res, next) {
  const match = /^Bearer ([^ ]+)$/.exec(req.get("authorization") || "");
  let claims;
  try {
    claims = jwt.verify(match?.[1], process.env.JWT_SECRET, {
      algorithms: ["HS256"], issuer: "ledger", audience: "ledger-session"
    });
    if (!mongoose.isObjectIdOrHexString(claims.sub) ||
        !mongoose.isObjectIdOrHexString(claims.jti)) throw new Error();
  } catch {
    return res.status(401).json({ message: "Sign in with an email code to continue." });
  }
  try {
    const session = await AuthSession.exists({
      _id: claims.jti, user: claims.sub, expiresAt: { $gt: new Date() }
    });
    const user = session && await User.findById(claims.sub);
    if (!user || (claims.authVersion || null) !== (user.authVersion || null)) {
      return res.status(401).json({ message: "Your session has expired." });
    }
    req.user = user;
    req.userId = claims.sub;
    req.sessionId = claims.jti;
    req.verifiedEmail = claims.verifiedEmail === user.email ? user.email : null;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ message: "Administrator access is required." });
  next();
}

module.exports = { authenticate, requireAdmin };
