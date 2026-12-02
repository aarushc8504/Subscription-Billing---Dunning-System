const bcrypt = require("bcryptjs");
const User = require("../models/User");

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

async function createAccount(body) {
  const fields = accountFields(body);
  const { password, confirmPassword } = body;
  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw Object.assign(new Error("Use at least 8 characters and at most 72 UTF-8 bytes for the password."), { status: 400 });
  }
  if (password !== confirmPassword) {
    throw Object.assign(new Error("Passwords must match."), { status: 400 });
  }
  return User.create({ ...fields, password: await bcrypt.hash(password, 12), role: "user", welcomeEmailPending: true });
}

module.exports = { publicUser, accountFields, createAccount };
