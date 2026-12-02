const mongoose = require("mongoose");

module.exports = mongoose.model("BillingNotice", new mongoose.Schema({
  _id: String,
  state: { type: String, enum: ["sending", "accepted", "failed", "unavailable"] },
  nextAttemptAt: Date,
  attempts: { type: Number, default: 0 },
  providerId: String
}, { timestamps: true }));
