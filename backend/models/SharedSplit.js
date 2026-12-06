const mongoose = require("mongoose");
const { Schema } = mongoose;

const memberFields = { name: String, email: String };

const config = new Schema({
  _id: { type: Schema.Types.ObjectId, ref: "Subscription" },
  user: { type: Schema.Types.ObjectId, required: true },
  members: { type: [new Schema(memberFields, { _id: false })], default: [] },
  daysBefore: Number,
  paymentNote: String,
  reminders: Boolean
});
config.index({ "members.email": 1 });

const cycle = new Schema({
  _id: String,
  user: { type: Schema.Types.ObjectId, required: true },
  subscription: { type: Schema.Types.ObjectId, required: true },
  subscriptionName: String,
  billingInterval: String,
  autopay: Boolean,
  renewalOn: String,
  dueOn: String,
  totalPaise: Number,
  ownerPaise: Number,
  paymentNote: String,
  members: [new Schema({ ...memberFields, sharePaise: Number, paidAt: Date, reportedPaidAt: Date }, { _id: false })]
}, { timestamps: true });
cycle.index({ user: 1, subscription: 1, renewalOn: -1 });
cycle.index({ dueOn: 1 });
cycle.index({ "members.email": 1, renewalOn: -1 });

module.exports = {
  SharedSplit: mongoose.model("SharedSplit", config),
  SharedSplitCycle: mongoose.model("SharedSplitCycle", cycle)
};
