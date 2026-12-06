
const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            minlength: 2,
            maxlength: 80
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        password: {
            type: String,
            required: true,
            select: false
        },
        phone: {
            type: String,
            default: ""
        },
        role: {
            type: String,
            enum: ["user", "admin"],
            default: "user"
        },
        welcomeEmailPending: Boolean,
        welcomeEmailLeaseUntil: Date,
        authVersion: String,
        recoveryEmailPending: Boolean,
        resetChallenge: {
            type: new mongoose.Schema({
                id: String, digest: String, expiresAt: Date, resendAfter: Date,
                guesses: Number, ready: Boolean
            }, { _id: false }),
            select: false
        },
        loginChallenge: {
            type: new mongoose.Schema({
                id: String,
                digest: String,
                expiresAt: Date,
                deadline: Date,
                resendAfter: Date,
                guesses: Number,
                resends: Number,
                ready: Boolean
            }, { _id: false }),
            select: false
        }
    },
    {
        timestamps: true
    }
);

userSchema.index({ "loginChallenge.id": 1 }, { sparse: true });

module.exports = mongoose.model("User", userSchema);
