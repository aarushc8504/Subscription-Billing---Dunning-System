const mongoose = require("mongoose");

module.exports = mongoose.model("AuthSession", new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}));
