const express = require("express");
const { stripeClient, recordStripeEvent } = require("../services/stripe-payments");

const router = express.Router();

router.post("/", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({ message: "Stripe webhooks are unavailable." });
  }
  const client = stripeClient();
  let event;
  try {
    event = client.webhooks.constructEvent(req.body, req.get("stripe-signature"), process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return res.status(400).json({ message: "Invalid Stripe signature." });
  }
  const recorded = await recordStripeEvent(event);
  res.json({ received: true, recorded });
});

module.exports = router;
