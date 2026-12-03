
const express = require("express");
const { authenticate } = require("../middleware/auth");
const mongoose = require("mongoose");

const Subscription = require("../models/Subscription");
const PlanChange = require("../models/PlanChange");
const Invoice = require("../models/Invoice");
const streamingProviders = require("../../shared/streaming-providers.json");
const { followingBillingDate } = require("../services/automatic-invoices");

const router = express.Router();

function getUserId(req) {
    return req.user.id ||
        req.user.userId ||
        req.user._id ||
        req.user.sub;
}


router.use(authenticate);

function validPrice(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 99999999;
}

function cleanPlan(plan) {
    const { planName, priceInPaise } = plan || {};
    if (typeof planName !== "string" || !planName.trim() || planName.trim().length > 80 ||
        !validPrice(priceInPaise)) return null;
    return { planName: planName.trim(), priceInPaise };
}

function intervalLabel(interval) {
    return interval === "year" ? "Yearly" : "Monthly";
}

router.post("/", async (req, res) => {
    const { name, planName, priceInPaise, currentPeriodStart, nextBillingDate, billingMode = "ledger",
        streamingProvider, billingInterval = "month" } = req.body || {};
    if (!["ledger", "external", "demo"].includes(billingMode) ||
        (billingMode === "ledger" ? streamingProvider !== undefined :
            typeof streamingProvider !== "string" || !Object.hasOwn(streamingProviders, streamingProvider)) ||
        !["month", "year"].includes(billingInterval)) {
        return res.status(400).json({ message: "Choose a valid streaming service, billing mode, and billing interval." });
    }
    const plan = cleanPlan({
        priceInPaise,
        planName: billingMode === "external" || planName === undefined ? intervalLabel(billingInterval) : planName
    });
    const start = typeof currentPeriodStart === "string" ? new Date(currentPeriodStart) : null;
    const end = typeof nextBillingDate === "string" ? new Date(nextBillingDate) : null;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
        !plan || !start || !end || !(end > start)) {
        return res.status(400).json({ message: "Enter a subscription name, price, and ordered billing dates." });
    }
    const subscription = await Subscription.create({
        user: req.userId, name: name.trim(), ...plan, billingMode, streamingProvider, billingInterval,
        currentPeriodStart: start, nextBillingDate: end
    });
    res.status(201).json({ subscription });
});

router.get("/", async (req, res) => {
    try {
        const userId = getUserId(req);

        if (!mongoose.isValidObjectId(userId)) {
            return res.status(401).json({
                message: "Invalid user session."
            });
        }



        const subscriptions = await Subscription.find({
            user: userId, deletedAt: null
        }).sort({ createdAt: 1 }).select("+stripeCustomer +stripePaymentMethod");

        const monthlyTotalInPaise = subscriptions.reduce(
            (total, subscription) => {
                return subscription.status === "active" && subscription.billingMode !== "demo"
                    ? total + Math.round(subscription.priceInPaise / (subscription.billingInterval === "year" ? 12 : 1))
                    : total;
            },
            0
        );

        return res.json({
            subscriptions: subscriptions.map(subscription => ({
                id: subscription._id.toString(),
                name: subscription.name,
                planName: subscription.planName,
                priceInPaise: subscription.priceInPaise,
                color: subscription.color,
                icon: subscription.icon,
                status: subscription.status,
                billingMode: subscription.billingMode,
                streamingProvider: subscription.streamingProvider,
                billingInterval: subscription.billingInterval,
                renewalReminders: subscription.renewalReminders,
                autopayStatus: subscription.autopayStatus,
                autoInvoice: subscription.autoInvoice,
                retryCardLast4: subscription.retryCardLast4,
                retryCardReady: Boolean(subscription.stripeCustomer && subscription.stripePaymentMethod),
                renewalCheckIns: subscription.renewalCheckIns,
                currentPeriodStart: subscription.currentPeriodStart,
                nextBillingDate: subscription.nextBillingDate,
                nextRenewalPeriodEnd: subscription.nextBillingDate && followingBillingDate(subscription.nextBillingDate, subscription.billingInterval),
                billingHistory: subscription.billingHistory
            })),
            monthlyTotalInPaise
        });
    } catch (error) {
        console.error("Subscriptions fetch error:", error.message);

        return res.status(500).json({
            message: "Unable to load subscriptions."
        });
    }
});

router.patch("/:id/price", async (req, res) => {
    const { priceInPaise } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(req.params.id) || !validPrice(priceInPaise)) {
        return res.status(400).json({ message: "Enter a price from ₹0 to ₹999,999.99." });
    }
    const updated = await Subscription.updateOne({
        _id: req.params.id, user: req.userId, status: { $ne: "canceled" }, deletedAt: null
    }, { $set: { priceInPaise } }, { runValidators: true });
    if (!updated.matchedCount) return res.status(404).json({ message: "Editable subscription not found." });
    res.json({ priceInPaise });
});

router.patch("/:id/automatic-invoices", async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id) || typeof req.body?.enabled !== "boolean") return res.sendStatus(400);
    const result = await Subscription.updateOne({ _id: req.params.id, user: getUserId(req),
        billingMode: "ledger", deletedAt: null, status: "active", nextBillingDate: { $type: "date" }
    }, { $set: { autoInvoice: req.body.enabled } });
    if (!result.matchedCount) return res.sendStatus(404);
    res.json({ enabled: req.body.enabled });
});

router.patch("/:id/autopay", async (req, res) => {
    const status = req.body?.status;
    if (!mongoose.isObjectIdOrHexString(req.params.id) || !["unknown", "on", "off"].includes(status)) {
        return res.status(400).json({ message: "Choose On, Off, or Not sure for AutoPay." });
    }
    const result = await Subscription.updateOne({
        _id: req.params.id, user: req.userId, billingMode: "external", status: { $ne: "canceled" }, deletedAt: null
    }, { $set: { autopayStatus: status } });
    if (!result.matchedCount) return res.status(404).json({ message: "Tracked subscription not found." });
    res.json({ status });
});

router.patch("/:id/renewal-reminders", async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id) || typeof req.body?.enabled !== "boolean") {
        return res.status(400).json({ message: "Choose a valid subscription and reminder preference." });
    }
    const result = await Subscription.updateOne({
        _id: req.params.id, user: req.userId, billingMode: { $in: ["external", "demo"] }, status: { $ne: "canceled" }
    }, { $set: { renewalReminders: req.body.enabled } });
    if (!result.matchedCount) return res.status(404).json({ message: "Subscription not found." });
    res.json({ enabled: req.body.enabled });
});

router.delete("/:id", async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
        return res.status(400).json({ message: "Invalid subscription ID." });
    }
    const owned = { _id: req.params.id, user: req.userId, deletedAt: null };
    const result = await Subscription.updateOne({ ...owned, status: "canceled" }, {
        $set: { deletedAt: new Date(), renewalReminders: false }
    });
    if (result.matchedCount) return res.sendStatus(204);
    if (await Subscription.exists(owned)) {
        return res.status(409).json({ message: "Cancel the subscription before deleting it." });
    }
    return res.status(404).json({ message: "Subscription not found." });
});

function isDateOnly(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function nextRenewalDate(value, interval, direction = 1) {
    const [year, month, day] = value.split("-").map(Number);
    const renewalMonth = month - 1 + direction * (interval === "year" ? 12 : 1);
    const lastDay = new Date(Date.UTC(year, renewalMonth + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, renewalMonth, Math.min(day, lastDay)));
}

router.post("/:id/renewal-check-ins", async (req, res) => {
    const { dueOn, response, paidOn, billingInterval } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(req.params.id) || !isDateOnly(dueOn) || !["paid", "unpaid"].includes(response)) {
        return res.status(400).json({ message: "Choose a valid renewal and payment response." });
    }
    const now = new Date();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
    const paid = response === "paid";
    if (paid && (!isDateOnly(paidOn) || paidOn < dueOn || paidOn > today)) {
        return res.status(400).json({ message: "Enter a payment date from the billing date through today." });
    }
    if (paid && paidOn > dueOn && !["month", "year"].includes(billingInterval)) {
        return res.status(400).json({ message: "Choose monthly or yearly billing for the new period." });
    }
    const owned = { _id: req.params.id, user: req.userId, billingMode: "external", status: { $ne: "canceled" } };
    const subscription = await Subscription.findOne(owned).select("nextBillingDate billingInterval priceInPaise");
    if (!subscription) return res.status(404).json({ message: "Tracked subscription not found." });
    if (!subscription.nextBillingDate || subscription.nextBillingDate.toISOString().slice(0, 10) !== dueOn) {
        return res.status(409).json({ message: "This renewal has changed. Refresh the subscription and try again." });
    }
    const interval = paidOn === dueOn ? subscription.billingInterval : billingInterval;
    const checkIn = { dueOn, response, ...(paid && { paidOn, amountInPaise: subscription.priceInPaise }), recordedAt: now };
    const result = await Subscription.updateOne({
        ...owned, nextBillingDate: subscription.nextBillingDate,
        ...(paid && { priceInPaise: subscription.priceInPaise }),
        renewalCheckIns: { $not: { $elemMatch: { dueOn, response } } }
    }, {
        $push: { renewalCheckIns: checkIn },
        ...(paid && { $set: {
            currentPeriodStart: new Date(paidOn),
            nextBillingDate: nextRenewalDate(paidOn, interval),
            billingInterval: interval,
            planName: intervalLabel(interval)
        } })
    }, { runValidators: true });
    if (!result.modifiedCount) return res.status(409).json({ message: "This response was already recorded or the renewal changed." });
    res.status(201).json({ checkIn });
});

router.patch("/:id/renewal-check-ins/:dueOn/amount", async (req, res) => {
    const { id, dueOn } = req.params;
    const { amountInPaise } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(id) || !isDateOnly(dueOn) ||
        !validPrice(amountInPaise)) {
        return res.status(400).json({ message: "Enter a valid renewal and amount from your receipt." });
    }
    const result = await Subscription.updateOne({
        _id: id, user: req.userId, billingMode: "external", deletedAt: null,
        renewalCheckIns: { $elemMatch: { dueOn, response: "paid", amountInPaise: null } }
    }, { $set: { "renewalCheckIns.$.amountInPaise": amountInPaise } }, { runValidators: true });
    if (!result.matchedCount) return res.status(404).json({ message: "Paid check-in with a missing amount was not found. Refresh billing to see saved amounts." });
    res.status(204).end();
});

router.get("/:id/plans", async (req, res) => {
    try {
        const userId = getUserId(req);

        if (!mongoose.isValidObjectId(userId) ||
            !mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid user or subscription ID."
            });
        }

        const subscription = await Subscription.findOne({
            _id: req.params.id,
            user: userId
        });

        if (!subscription) {
            return res.status(404).json({
                message: "Subscription not found."
            });
        }

        return res.json({
            subscriptionId: subscription._id.toString(),
            currentPlan: subscription.planName,
            currentPriceInPaise: subscription.priceInPaise,
            plans: subscription.availablePlans
        });
    } catch (error) {
        console.error("Plan catalog error:", error.message);

        return res.status(500).json({
            message: "Unable to load available plans."
        });
    }
});

router.put("/:id/plans", async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
        return res.status(400).json({ message: "Invalid subscription ID." });
    }
    const rows = req.body?.plans;
    if (!Array.isArray(rows) || rows.length > 20) {
        return res.status(400).json({ message: "Provide up to 20 alternative plans." });
    }
    const plans = rows.map(cleanPlan);
    if (plans.some(plan => !plan) || new Set(plans.map(plan => plan.planName)).size !== plans.length) {
        return res.status(400).json({ message: "Each alternative needs a unique name and valid price." });
    }
    const result = await Subscription.updateOne({
        _id: req.params.id, user: req.userId
    }, { $set: { availablePlans: plans } });
    if (!result.matchedCount) return res.status(404).json({ message: "Subscription not found." });
    res.json({ plans });
});

router.post("/:id/change-plan", async (req, res) => {
    const { id } = req.params;
    const { planName } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(id)) {
        return res.status(400).json({ message: "Invalid subscription ID." });
    }
    if (typeof planName !== "string" || !planName.trim()) {
        return res.status(400).json({ message: "Choose a valid plan." });
    }

    const result = await mongoose.connection.transaction(async session => {
        const subscription = await Subscription.findOne({ _id: id, user: req.userId }).session(session);
        if (!subscription) return { status: 404, message: "Subscription not found." };
        if (subscription.billingMode === "external") {
            return { status: 400, message: "Manage plan changes with the streaming service." };
        }
        if (subscription.status !== "active") return { status: 400, message: "Only active subscriptions can change plans." };
        const selected = subscription.availablePlans.find(plan => plan.planName === planName.trim());
        if (!selected) return { status: 400, message: "That plan is not available for this subscription." };
        if (selected.planName === subscription.planName) return { status: 400, message: "You are already using this plan." };
        if (![selected.priceInPaise, subscription.priceInPaise].every(Number.isSafeInteger)) {
            return { status: 400, message: "Invalid subscription price." };
        }

        const now = new Date();
        const day = 86400000;
        const annual = subscription.billingInterval === "year";
        const periodEnd = subscription.nextBillingDate > now ? subscription.nextBillingDate : annual
            ? nextRenewalDate(now.toISOString().slice(0, 10), "year") : new Date(+now + 30 * day);
        const start = subscription.currentPeriodStart;
        const periodStart = start && start < now && start < periodEnd ? start : annual
            ? nextRenewalDate(periodEnd.toISOString().slice(0, 10), "year", -1) : new Date(+periodEnd - 30 * day);
        const remainingFraction = Math.min(1, (periodEnd - now) / (periodEnd - periodStart));
        const difference = selected.priceInPaise - subscription.priceInPaise;
        const adjustmentInPaise = Math.round(Math.abs(difference) * remainingFraction);
        const changeType = difference > 0 ? "upgrade" : difference < 0 ? "downgrade" : "unchanged";
        const adjustmentType = adjustmentInPaise === 0 ? "none" : difference > 0 ? "charge" : "credit";
        let invoice;
        if (adjustmentType === "charge") {
            [invoice] = await Invoice.create([{
                user: req.userId,
                subscription: subscription._id,
                description: (subscription.billingMode === "demo" ? "Sandbox demo · " : "") +
                    "Proration - " + subscription.name + ": " + subscription.planName + " to " + selected.planName,
                amountInPaise: adjustmentInPaise,
                billingPeriodStart: now,
                billingPeriodEnd: periodEnd,
                dueDate: new Date(+now + 7 * day),
                status: "open"
            }], { session });
        }
        const [history] = await PlanChange.create([{
            user: req.userId,
            subscription: subscription._id,
            oldPlanName: subscription.planName,
            newPlanName: selected.planName,
            oldPriceInPaise: subscription.priceInPaise,
            newPriceInPaise: selected.priceInPaise,
            changeType,
            adjustmentType,
            adjustmentInPaise,
            prorationInvoice: invoice?._id || null,
            remainingFraction,
            periodStart,
            periodEnd
        }], { session });

        subscription.planName = selected.planName;
        subscription.priceInPaise = selected.priceInPaise;
        subscription.currentPeriodStart = periodStart;
        subscription.nextBillingDate = periodEnd;
        await subscription.save({ session });

        return {
            message: "Plan changed successfully.",
            subscription: {
                id: subscription.id, name: subscription.name, planName: subscription.planName,
                priceInPaise: subscription.priceInPaise, currentPeriodStart: periodStart, nextBillingDate: periodEnd
            },
            planChange: {
                id: history.id, oldPlanName: history.oldPlanName, newPlanName: history.newPlanName,
                changeType, adjustmentType, adjustmentInPaise, prorationInvoiceId: invoice?.id || null,
                remainingFraction, periodStart, periodEnd
            },
            invoice: invoice ? {
                id: invoice.id, description: invoice.description, amountInPaise: invoice.amountInPaise,
                status: invoice.status, dueDate: invoice.dueDate
            } : null,
            note: "Upgrade charges create an open proration invoice. Downgrade credits are recorded in plan history."
        };
    });
    if (result.status) return res.status(result.status).json({ message: result.message });
    res.json(result);
});

router.get("/:id/changes", async (req, res) => {
    try {
        const userId = getUserId(req);

        if (
            !mongoose.isValidObjectId(userId) ||
            !mongoose.isValidObjectId(req.params.id)
        ) {
            return res.status(400).json({
                message: "Invalid user or subscription ID."
            });
        }

        const subscription = await Subscription.exists({
            _id: req.params.id,
            user: userId
        });

        if (!subscription) {
            return res.status(404).json({
                message: "Subscription not found."
            });
        }

        const changes = await PlanChange.find({
            subscription: req.params.id,
            user: userId
        }).sort({ createdAt: -1 });

        return res.json({
            changes,
            count: changes.length
        });
    } catch (error) {
        console.error("Plan change history error:", error.message);

        return res.status(500).json({
            message: "Unable to load plan change history."
        });
    }
});

router.patch("/:id/cancel", async (req, res) => {
    try {
        const userId = getUserId(req);

        if (!mongoose.isValidObjectId(userId)) {
            return res.status(401).json({
                message: "Invalid user session."
            });
        }

        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid subscription ID."
            });
        }

        const subscription = await Subscription.findOne({
            _id: req.params.id,
            user: userId
        });

        if (!subscription) {
            return res.status(404).json({
                message: "Subscription not found."
            });
        }

        if (subscription.status === "canceled") {
            return res.status(400).json({
                message: "This subscription is already canceled."
            });
        }

        subscription.status = "canceled";
        await subscription.save();

        return res.json({
            message: "Subscription canceled successfully.",
            subscription: {
                id: subscription._id.toString(),
                name: subscription.name,
                planName: subscription.planName,
                priceInPaise: subscription.priceInPaise,
                status: subscription.status
            }
        });
    } catch (error) {
        console.error("Subscription cancellation error:", error.message);

        return res.status(500).json({
            message: "Unable to cancel subscription."
        });
    }
});

module.exports = router;
