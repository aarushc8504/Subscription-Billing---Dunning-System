require("dotenv").config({ path: require("node:path").join(__dirname, "../.env"), quiet: true });
const mongoose = require("mongoose");
const User = require("../models/User");

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || !process.env.MONGODB_URI) {
    throw new Error("Usage: npm run promote-admin -- <existing-account-email>. Configure MONGODB_URI first.");
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const result = await User.updateOne({ email }, { $set: { role: "admin" }, $unset: { loginChallenge: 1 } });
  if (!result.matchedCount) throw new Error("Register that account before granting administrator access.");
  console.log("Administrator access granted.");
}

main().catch(error => {
  console.error(error instanceof mongoose.Error ? "Database operation failed." : error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
