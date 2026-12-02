const express = require("express");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { accountFields, publicUser } = require("../services/accounts");

const router = express.Router();
router.use(authenticate);

router.get("/", (req, res) => res.json({ user: publicUser(req.user) }));

router.patch("/", async (req, res) => {
  const fields = accountFields(req.body);
  const user = await User.findByIdAndUpdate(req.userId, {
    $set: fields, $unset: { loginChallenge: 1 }
  }, { returnDocument: "after", runValidators: true });
  if (!user) return res.status(404).json({ message: "Account not found." });
  res.json({ message: "Profile updated successfully.", user: publicUser(user) });
});

module.exports = router;
