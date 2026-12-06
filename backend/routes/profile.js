const express = require("express");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { accountFields, publicUser } = require("../services/accounts");

const router = express.Router();
router.use(authenticate);

router.get("/", (req, res) => res.json({ user: publicUser(req.user) }));

router.patch("/", async (req, res) => {
  const fields = accountFields(req.body);
  const emailChanged = fields.email !== req.user.email;
  const user = await User.findOneAndUpdate({ _id: req.userId, email: req.user.email }, {
    $set: { ...fields, ...(emailChanged && { recoveryEmailPending: true }) },
    $unset: { loginChallenge: 1, ...(emailChanged && { resetChallenge: 1 }) }
  }, { returnDocument: "after", runValidators: true });
  if (!user) return res.status(409).json({ message: "Your profile changed. Reload and try again." });
  res.json({ message: "Profile updated successfully.", user: publicUser(user) });
});

module.exports = router;
