require("dotenv").config({
  path: require("path").join(__dirname, "..", ".env")
});

const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Subscription = require("../models/Subscription");

const [SUBSCRIPTION_ID, INVOICE_ID] = process.argv.slice(2);

async function main() {
  try {
    if (![SUBSCRIPTION_ID, INVOICE_ID].every(mongoose.isObjectIdOrHexString)) {
      throw new Error("Usage: node backend/scripts/reactivate-recovered-subscription.js <subscription-id> <invoice-id>");
    }
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing from backend/.env");
    }

    await mongoose.connect(process.env.MONGODB_URI);

    const invoice = await Invoice.findOne({
      _id: INVOICE_ID,
      subscription: SUBSCRIPTION_ID,
      status: "paid",
      dunningStatus: "recovered"
    });

    if (!invoice) {
      console.log(
        "Safety check failed: matching paid and recovered invoice not found."
      );
      return;
    }

    const subscription = await Subscription.findOne({ _id: SUBSCRIPTION_ID, user: invoice.user });

    if (!subscription) {
      console.log("Subscription not found.");
      return;
    }

    if (subscription.status === "canceled") {
      console.log(
        "Subscription is canceled. It will not be reactivated automatically."
      );
      return;
    }

    if (subscription.status !== "past_due") {
      console.log(
        `No change needed. Current subscription status: ${subscription.status}`
      );
      return;
    }

    subscription.status = "active";
    await subscription.save();

    console.log("Subscription successfully reactivated.");
    console.log({
      name: subscription.name,
      planName: subscription.planName,
      status: subscription.status,
      invoiceId: invoice._id.toString(),
      invoiceStatus: invoice.status,
      dunningStatus: invoice.dunningStatus
    });
  } catch (error) {
    console.error("Reactivation failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
