const mongoose = require("mongoose");

module.exports = mongoose.model("PendingRegistration", new mongoose.Schema({
  _id: String,
  name: { type: String, required: true },
  phone: String,
  password: { type: String, required: true, select: false },
  challengeId: { type: String, required: true, unique: true },
  digest: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  deadline: { type: Date, required: true, expires: 0 },
  resendAfter: { type: Date, required: true },
  guesses: { type: Number, required: true },
  resends: { type: Number, required: true },
  ready: { type: Boolean, required: true }
}));
