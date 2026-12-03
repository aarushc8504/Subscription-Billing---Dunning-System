const express = require("express");
const { contactEmail } = require("../../shared/public-site.json");
const { rateLimit } = require("../middleware/rate-limit");
const { sendEmail } = require("../services/email");

const router = express.Router();
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function validateContact(req, res, next) {
  const field = name => typeof req.body?.[name] === "string" ? req.body[name].trim() : "";
  const name = field("name");
  const email = field("email").toLowerCase();
  const subject = field("subject");
  const message = field("message");
  if (!name || name.length > 80 || /[\r\n]/.test(name)) {
    return res.status(400).json({ message: "Enter a name of up to 80 characters." });
  }
  if (email.length > 254 || !emailPattern.test(email)) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }
  if (!subject || subject.length > 120 || /[\x00-\x1f\x7f]/.test(subject)) {
    return res.status(400).json({ message: "Enter a subject of up to 120 characters on one line." });
  }
  if (!message || message.length > 4000) {
    return res.status(400).json({ message: "Enter a message of up to 4,000 characters." });
  }
  res.locals.contact = { name, email, subject, message };
  next();
}

router.post("/", validateContact,
  rateLimit("contact-ip", 20, 15, req => req.ip),
  rateLimit("contact-email", 3, 15, (req, res) => res.locals.contact.email),
  async (req, res) => {
    const { name, email, subject, message } = res.locals.contact;
    const recipient = process.env.CONTACT_RECIPIENT || contactEmail;
    const result = await sendEmail("contact", recipient, {
      subject: "Ledger contact: " + subject,
      replyTo: email,
      text: ["New message from the Ledger contact form.", "Name: " + name, "Email: " + email, "", message].join("\n")
    });
    if (result.status !== "accepted") {
      return res.status(503).json({ message: "We couldn’t send your message. Try again later." });
    }
    res.status(202).json({ message: "Thanks. Your message was sent to the Ledger team." });
  }
);

module.exports = router;
