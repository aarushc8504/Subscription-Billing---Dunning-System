require("dotenv").config({
  path: require("path").join(__dirname, "..", ".env")
});

const mongoose = require("mongoose");
const Subscription = require("../models/Subscription");
const Invoice = require("../models/Invoice");

const [USER_ID, SUBSCRIPTION_ID, INVOICE_ID] = process.argv.slice(2);

async function main() {
  try {
    if (![USER_ID, SUBSCRIPTION_ID, INVOICE_ID].every(mongoose.isObjectIdOrHexString)) {
      throw new Error("Usage: node backend/scripts/repair-billing-dates.js <user-id> <subscription-id> <invoice-id>");
    }
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing.");
    }

    await mongoose.connect(process.env.MONGODB_URI);

    const invoice = await Invoice.findOne({
      _id: INVOICE_ID,
      user: USER_ID,
      subscription: SUBSCRIPTION_ID,
      status: "paid",
      dunningStatus: "recovered"
    });

    if (!invoice) {
      throw new Error("The expected paid, recovered invoice was not found.");
    }

    const subscription = await Subscription.findOne({
      _id: SUBSCRIPTION_ID,
      user: USER_ID
    });

    if (!subscription) {
      throw new Error("Subscription not found.");
    }

    if (subscription.status !== "active") {
      throw new Error(
        `Expected active subscription; found ${subscription.status}.`
      );
    }

    if (
      subscription.currentPeriodStart ||
      subscription.nextBillingDate
    ) {
      throw new Error(
        "Billing dates already exist. No changes were made."
      );
    }

    const periodStart = invoice.billingPeriodStart;
    const nextBillingDate = invoice.billingPeriodEnd;
    if (!periodStart || !nextBillingDate || !(nextBillingDate > periodStart)) {
      throw new Error("The invoice has no valid billing dates.");
    }

    subscription.currentPeriodStart = periodStart;
    subscription.nextBillingDate = nextBillingDate;

    await subscription.save();

    console.log("Subscription billing dates repaired.");
    console.log({
      name: subscription.name,
      status: subscription.status,
      currentPeriodStart: subscription.currentPeriodStart,
      nextBillingDate: subscription.nextBillingDate
    });
  } catch (error) {
    console.error("Repair failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
