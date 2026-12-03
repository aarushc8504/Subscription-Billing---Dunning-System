
const mongoose = require("mongoose");
const streamingProviders = require("../../shared/streaming-providers.json");

const subscriptionSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        planName: {
            type: String,
            required: true,
            trim: true
        },
        priceInPaise: {
            type: Number,
            required: true,
            min: 0,
            validate: {
                validator: Number.isSafeInteger,
                message: "Price must be an integer in paise."
            }
        },
        color: {
            type: String,
            default: "#3FA66E"
        },
        icon: {
            type: String,
            default: "credit-card"
        },
        status: {
            type: String,
            enum: ["trialing", "active", "past_due", "canceled"],
            default: "active",
            required: true
        },
        currentPeriodStart: {
            type: Date,
            default: null
        },
        nextBillingDate: {
            type: Date,
            default: null
        },
        availablePlans: {
            type: [{ _id: false, planName: String, priceInPaise: Number }],
            default: []
        },
        billingMode: { type: String, enum: ["ledger", "external", "demo"], default: "ledger" },
        streamingProvider: { type: String, enum: Object.keys(streamingProviders) },
        billingInterval: { type: String, enum: ["month", "year"], default: "month" },
        renewalReminders: { type: Boolean, default: false },
        autopayStatus: { type: String, enum: ["unknown", "on", "off"], default: "unknown" },
        deletedAt: Date,
        renewalCheckIns: {
            type: [{
                dueOn: { type: String, required: true },
                response: { type: String, enum: ["paid", "unpaid"], required: true },
                paidOn: String,
                amountInPaise: { type: Number, min: 0, validate: Number.isSafeInteger },
                recordedAt: { type: Date, required: true }
            }],
            default: []
        },
        stripeCustomer: { type: String, select: false },
        stripePaymentMethod: { type: String, select: false },
        stripeCardSetupKey: { type: String, select: false },
        retryCardLast4: String,
        autoInvoice: { type: Boolean, default: false },
        billingHistory: {
            type: [{
                status: {
                    type: String,
                    enum: ["paid", "retrying", "failed"]
                },
                date: Date,
                amountInPaise: {
                    type: Number,
                    min: 0,
                    validate: Number.isSafeInteger
                }
            }],
            default: []
        }
    },
    {
        timestamps: true
    }
);

subscriptionSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("Subscription", subscriptionSchema);
