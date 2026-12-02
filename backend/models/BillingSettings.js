const mongoose = require("mongoose");

const settingsSchema = new mongoose.Schema({
  _id: String,
  retryDays: { type: [Number], default: [1, 3, 5, 7] },
  adminRevision: { type: Number, default: 0 },
  templates: { type: Map, of: String }
});

module.exports = mongoose.model("BillingSettings", settingsSchema);
