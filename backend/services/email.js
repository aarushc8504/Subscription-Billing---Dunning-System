const nodemailer = require("nodemailer");

const templates = {
  welcome: ({ name }) => ({
    subject: "Welcome to Ledger",
    text: `Hi ${name},\n\nYour Ledger account is ready. Sign in to manage subscriptions and invoices.`
  }),
  otp: ({ code, minutes }) => ({
    subject: "Your Ledger sign-in code",
    text: `Your sign-in code is ${code}. It expires in ${minutes} minutes and can only be used once.\n\nIf you did not request it, ignore this email.`
  })
};

function emailConfigured() {
  return process.env.EMAIL_PROVIDER === "gmail"
    ? Boolean(process.env.GMAIL_SMTP_USER && process.env.GMAIL_APP_PASSWORD)
    : Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

async function sendEmail(type, to, fields, key) {
  const message = templates[type] ? templates[type](fields) : fields;
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!emailConfigured()) {
    console.warn("Email provider unavailable", { type });
    return { status: "unavailable" };
  }
  try {
    if (process.env.EMAIL_PROVIDER === "gmail") {
      const user = process.env.GMAIL_SMTP_USER;
      const transport = nodemailer.createTransport({
        service: "gmail",
        auth: { user, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s/g, "") },
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000
      });
      const result = await transport.sendMail({ from: { name: "Ledger", address: user }, to, ...message });
      if (!result.accepted.length) return { status: "failed" };
      console.info("Email accepted by provider", { type });
      return { status: "accepted", providerId: result.messageId };
    }
    const headers = { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" };
    if (key) headers["Idempotency-Key"] = key;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], ...message })
    });
    const result = response.ok && await response.json();
    if (typeof result?.id !== "string") {
      console.warn("Email provider rejected request", { type, httpStatus: response.status });
      return { status: "failed" };
    }
    console.info("Email accepted by provider", { type, providerId: result.id });
    return { status: "accepted", providerId: result.id };
  } catch {
    console.warn("Email provider request failed", { type });
    return { status: "failed" };
  }
}

module.exports = { emailConfigured, sendEmail };
