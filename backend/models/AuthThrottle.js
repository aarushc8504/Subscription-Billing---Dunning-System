const mongoose = require("mongoose");

module.exports = mongoose.model("AuthThrottle", new mongoose.Schema({
  _id: String,
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}));
