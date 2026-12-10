if (require.main === module) require("dotenv").config({
  path: require("path").join(__dirname, ".env"),
  quiet: true
});

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const cron = require("node-cron");

const authRoutes = require("./routes/auth");
const contactRoutes = require("./routes/contact");
const sharedSplitRoutes = require("./routes/shared-splits");
const adminRoutes = require("./routes/admin");
const profileRoutes = require("./routes/profile");
const subscriptionRoutes = require("./routes/subscriptions");
const invoiceRoutes = require("./routes/invoices");
const paymentRoutes = require("./routes/payments");
const dunningRoutes = require("./routes/dunning");
const webhookRoutes = require("./routes/webhooks");
const stripeWebhook = require("./routes/stripe-webhook");
const analyticsRoutes = require("./routes/analytics");
const { processBillingNotices } = require("./services/billing-notices");
const { processSharedSplitReminders } = require("./services/shared-splits");
const { startRenderKeepalive } = require("./services/render-keepalive");
const { generateAutomaticInvoices } = require("./services/automatic-invoices");
const { processDueRetries } = require("./services/dunning");
const { pages: publicPages } = require("../shared/public-site.json");
const androidRelease = require("../shared/android-release.json");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use("/api/webhooks/stripe", stripeWebhook);
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (req, res) => {
  res.json({
    status: "OK",
    database:
      mongoose.connection.readyState === 1
        ? "connected"
        : "disconnected"
  });
});

app.get("/api/android-release", (_req, res) => {
  res.set("Cache-Control", "no-cache").json(androidRelease);
});

app.use("/api/auth", authRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/shared-splits", sharedSplitRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/subscriptions", subscriptionRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/dunning", dunningRoutes);
app.use("/api/webhooks", webhookRoutes);

const frontend = require("node:path").join(__dirname, "../dist");
const shared = require("node:path").join(__dirname, "../shared");
app.get("/assets/ledger-logo.png", (_req, res) => res.sendFile("ledger-logo.png", { root: shared }));
app.use("/assets", express.static(require("node:path").join(frontend, "assets")));
app.get([...Object.keys(publicPages), "/login", "/profile", "/dashboard", "/reports", "/admin", "/index.html", "/login.html", "/profile.html", "/dashboard.html"], (req, res, next) => {
  res.sendFile("index.html", { root: frontend }, error => {
    if (error?.code === "ENOENT") return res.status(503).send("Build the Ledger frontend with npm run build.");
    if (error) next(error);
  });
});

app.use((req, res) => {
  res.status(404).json({ message: "API route not found." });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === 11000) return res.status(409).json({ message: "A matching record already exists." });
  if (error.status === 400) return res.status(400).json({ message: error.type ? "Invalid request body." : error.message });
  if (error.public) return res.status(error.status).json({ message: error.message });
  console.error("API request failed", { type: error.name, code: error.code });
  return res.status(500).json({ message: "Unable to complete the request." });
});

async function startServer() {
  try {
    if (!process.env.PUBLIC_APP_URL && process.env.RENDER_EXTERNAL_URL) {
      process.env.PUBLIC_APP_URL = process.env.RENDER_EXTERNAL_URL;
    }
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing from backend/.env");
    }

    if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
      throw new Error("Configure JWT_SECRET with at least 32 bytes of random secret material.");
    }

    await mongoose.connect(process.env.MONGODB_URI);
    await Promise.all(mongoose.modelNames().map(name => mongoose.model(name).init()));

    console.log("MongoDB connected successfully.");

    cron.schedule("* * * * *", async () => {
      try {
        await processDueRetries();
      } catch (error) {
        console.error("Dunning scheduler error:", error.message);
      }
    }, { noOverlap: true });

    cron.schedule("*/5 * * * *", async () => {
      try {
        await processBillingNotices();
      } catch (error) {
        console.error("Billing notification job failed", { type: error.name, code: error.code });
      }
    }, { noOverlap: true });

    cron.schedule("*/5 * * * *", async () => {
      try {
        await processSharedSplitReminders();
      } catch (error) {
        console.error("Shared split reminder job failed", { type: error.name, code: error.code });
      }
    }, { noOverlap: true });

    cron.schedule("* * * * *", async () => {
      try {
        await generateAutomaticInvoices();
      } catch (error) {
        console.error("Automatic invoice job failed", { type: error.name, code: error.code });
      }
    }, { noOverlap: true });

    console.log(
      "Dunning scheduler enabled: checking due retries every minute."
    );

    app.listen(PORT, () => {
      console.log(`Ledger API running at http://localhost:${PORT}`);
      startRenderKeepalive();
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

if (require.main === module) startServer();
module.exports = app;
