
const mongoose = require("mongoose");

const webhookEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
    required: true,
    trim: true,
    unique: true
  },
  provider: {
    type: String,
    default: "mock",
    enum: ["mock", "stripe"]
  },
  type: {
    type: String,
    required: true,
    enum: ["payment.succeeded", "payment.failed", "payment_intent.succeeded", "payment_intent.payment_failed"]
  },
  invoice: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Invoice",
    required: true
  },
  status: {
    type: String,
    enum: ["processing", "processed", "failed"],
    default: "processing"
  },
  resultMessage: {
    type: String,
    default: null
  },
  processedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

module.exports = mongoose.model("WebhookEvent", webhookEventSchema);
