const nodemailer = require("nodemailer");

function escapeHtml(text) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return text.replace(/[&<>"']/g, character => entities[character]);
}

function welcomeEmail({ name }) {
  let dashboard = "";
  if (process.env.PUBLIC_APP_URL) {
    try {
      const url = new URL("/dashboard", process.env.PUBLIC_APP_URL);
      if (url.protocol === "https:" && url.hostname !== "localhost") dashboard = url.href;
    } catch {
      // The welcome email can still be sent without a public dashboard URL.
    }
  }
  const greeting = `Hi ${name},`;
  const intro = "Welcome to Ledger. Your account is ready, and you’ve verified your email.";
  const next = "Start by adding a subscription. Ledger brings your upcoming renewals, invoices, and payment history into one place.";
  const text = [greeting, intro, next, dashboard && "Open Ledger: " + dashboard, "The Ledger team"].filter(Boolean).join("\n\n");
  const link = dashboard ? `<p style="margin:28px 0"><a href="${escapeHtml(dashboard)}" style="display:inline-block;background:#315641;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Open Ledger</a></p>` : "";
  return { subject: "Welcome to Ledger", text, html: `
    <div style="background:#f5f4ee;padding:24px 12px;color:#26352b;font:16px/1.6 Arial,sans-serif">
      <div style="max-width:540px;margin:0 auto;background:#fff;border:1px solid #dce1d9;border-radius:12px;padding:28px">
        <p style="color:#315641;font-weight:bold;margin:0">LEDGER</p>
        <h1 style="font:32px/1.15 Georgia,serif;margin:12px 0 20px">Welcome to Ledger</h1>
        <p>${escapeHtml(greeting)}</p><p>${intro}</p><p>${next}</p>
        ${link}<p style="margin:24px 0 0">The Ledger team</p>
      </div>
    </div>` };
}

const templates = {
  welcome: welcomeEmail,
  otp: ({ code, minutes }) => ({
    subject: "Your Ledger sign-in code",
    text: `Your sign-in code is ${code}. It expires in ${minutes} minutes and can only be used once.\n\nIf you did not request it, ignore this email.`
  })
};

function emailConfigured() {
  if (process.env.EMAIL_PROVIDER === "gmail-api") {
    const { GMAIL_API_USER, GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET, GMAIL_OAUTH_REFRESH_TOKEN } = process.env;
    return Boolean(GMAIL_API_USER && GMAIL_OAUTH_CLIENT_ID && GMAIL_OAUTH_CLIENT_SECRET && GMAIL_OAUTH_REFRESH_TOKEN);
  }
  return process.env.EMAIL_PROVIDER === "gmail"
    ? Boolean(process.env.GMAIL_SMTP_USER && process.env.GMAIL_APP_PASSWORD)
    : Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

async function sendWithGmailApi(type, to, message) {
  const { GMAIL_API_USER, GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET, GMAIL_OAUTH_REFRESH_TOKEN } = process.env;
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: GMAIL_OAUTH_CLIENT_ID,
      client_secret: GMAIL_OAUTH_CLIENT_SECRET,
      refresh_token: GMAIL_OAUTH_REFRESH_TOKEN
    })
  });
  const token = tokenResponse.ok && await tokenResponse.json();
  if (typeof token?.access_token !== "string" || !token.access_token) {
    console.warn("Gmail token refresh failed", { type, httpStatus: tokenResponse.status });
    return { status: "failed" };
  }

  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const mime = await transport.sendMail({ from: { name: "Ledger", address: GMAIL_API_USER }, to, ...message });
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ raw: mime.message.toString("base64url") })
  });
  const result = response.ok && await response.json();
  if (typeof result?.id !== "string" || !result.id) {
    console.warn("Gmail rejected message", { type, httpStatus: response.status });
    return { status: "failed" };
  }
  console.info("Email accepted by provider", { type });
  return { status: "accepted", providerId: result.id };
}

async function sendEmail(type, to, fields, key) {
  const message = templates[type] ? templates[type](fields) : fields;
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!emailConfigured()) {
    console.warn("Email provider unavailable", { type });
    return { status: "unavailable" };
  }
  try {
    if (process.env.EMAIL_PROVIDER === "gmail-api") {
      return await sendWithGmailApi(type, to, message);
    }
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
    const { replyTo, ...resendMessage } = message;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], ...resendMessage, ...(replyTo && { reply_to: replyTo }) })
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
