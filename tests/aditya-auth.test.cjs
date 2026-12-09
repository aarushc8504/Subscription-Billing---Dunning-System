const bcrypt = require("bcryptjs");
const { accountFields, accountCredentials, hashNewPassword, publicUser } = require("../backend/services/accounts");

test("profile input normalizes email and trims name and phone", () => {
  expect(accountFields({ name: "  Sam Patel ", email: " SAM@GMAIL.COM ", phone: " 1234 " })).toEqual({
    name: "Sam Patel", email: "sam@gmail.com", phone: "1234"
  });
});

test("public registration rejects an unsupported email domain", async () => {
  await expect(accountCredentials({
    name: "Sam Patel", email: "sam@example.test", password: "valid-pass-01", confirmPassword: "valid-pass-01"
  }, { publicRegistration: true })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("supported address") });
});

test("password reset and registration reject mismatched passwords", async () => {
  await expect(hashNewPassword({ password: "valid-pass-01", confirmPassword: "different-pass-02" }))
    .rejects.toMatchObject({ status: 400, message: "Passwords must match." });
});

test("password validation enforces bcrypt's UTF-8 byte limit", async () => {
  const password = "é".repeat(37);
  await expect(hashNewPassword({ password, confirmPassword: password }))
    .rejects.toMatchObject({ status: 400, message: expect.stringContaining("72 UTF-8 bytes") });
});

test("registration hashes credentials and public user responses omit password and challenge fields", async () => {
  const password = "valid-pass-01";
  const record = await accountCredentials({
    name: "Sam Patel", email: "sam@gmail.com", password, confirmPassword: password
  }, { publicRegistration: true });
  expect(record.password).not.toBe(password);
  expect(await bcrypt.compare(password, record.password)).toBe(true);
  expect(publicUser({ ...record, _id: "user-1", role: "user", authVersion: "private",
    resetChallenge: { digest: "private" }, loginChallenge: { digest: "private" } })).toEqual({
    id: "user-1", name: "Sam Patel", email: "sam@gmail.com", phone: "", role: "user", createdAt: undefined
  });
});
