const bcrypt = require("bcryptjs");
const User = require("../models/User");
const publicRegistrationDomains = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.in", "yahoo.in", "icloud.com", "me.com", "mac.com",
  "proton.me", "protonmail.com", "aol.com", "chitkara.edu.in", "sarasai.org"
]);

function publicUser(user) {
  return {
    id: user._id, name: user.name, email: user.email, phone: user.phone,
    role: user.role || "user", createdAt: user.createdAt
  };
}

function accountFields(body) {
  const { name, email, phone = "" } = body || {};
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80) {
    throw Object.assign(new Error("Name must contain 2 to 80 characters."), { status: 400 });
  }
  if (typeof email !== "string" || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw Object.assign(new Error("Enter a valid email address."), { status: 400 });
  }
  if (typeof phone !== "string" || phone.trim().length > 30) {
    throw Object.assign(new Error("Phone must contain at most 30 characters."), { status: 400 });
  }
  return { name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim() };
}

async function accountCredentials(body, { publicRegistration = false } = {}) {
  const fields = accountFields(body);
  if (publicRegistration) {
    const [local, domain] = fields.email.split("@");
    if (local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+)*$/.test(local)) {
      throw Object.assign(new Error("Enter a valid email address."), { status: 400 });
    }
    if (!publicRegistrationDomains.has(domain)) {
      throw Object.assign(new Error("Use a supported address such as Gmail, Outlook, Yahoo, iCloud, Proton Mail, AOL, chitkara.edu.in or sarasai.org."), { status: 400 });
    }
  }
  return { ...fields, password: await hashNewPassword(body) };
}

async function hashNewPassword({ password, confirmPassword } = {}) {
  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw Object.assign(new Error("Use at least 8 characters and at most 72 UTF-8 bytes for the password."), { status: 400 });
  }
  if (password !== confirmPassword) {
    throw Object.assign(new Error("Passwords must match."), { status: 400 });
  }
  return bcrypt.hash(password, 12);
}

async function createAccount(body) {
  return User.create({ ...await accountCredentials(body), role: "user", welcomeEmailPending: true });
}

module.exports = { publicUser, accountFields, accountCredentials, createAccount, hashNewPassword };
