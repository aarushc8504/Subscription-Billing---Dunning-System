const { defaultRetryDays, validateRetryDays, retryDate } = require("../backend/services/retry-policy");
const { predictRisk } = require("../backend/services/payment-risk");

test("retry policy accepts increasing days and rejects duplicates, unsorted days, and out-of-range days", () => {
  expect(validateRetryDays([1, 3, 90])).toBe(true);
  for (const invalid of [[1, 1], [3, 1], [0], [91], []]) expect(validateRetryDays(invalid)).toBe(false);
});

test("the default first and second retries are scheduled relative to the first failure", () => {
  const firstFailure = new Date("2026-12-01T12:45:00Z");
  expect(retryDate(firstFailure, defaultRetryDays, 0)).toEqual(new Date("2026-12-02T12:45:00Z"));
  expect(retryDate(firstFailure, defaultRetryDays, 1)).toEqual(new Date("2026-12-04T12:45:00Z"));
});

test("no further retry is scheduled once the policy is exhausted", () => {
  expect(retryDate(new Date("2026-12-01"), defaultRetryDays, defaultRetryDays.length)).toBeNull();
});

test("risk is unavailable when the target subscription has no valid first-attempt history", () => {
  const row = { invoice: "inv-1", subscription: "other", occurredAt: new Date("2026-12-01"),
    status: "failed", amountInPaise: 49900 };
  expect(predictRisk([row, { ...row, subscription: "target", amountInPaise: 0 }], "target", 49900, "live"))
    .toMatchObject({ available: false, environment: "live", reason: expect.stringContaining("no verified") });
});

test("risk counts the earliest outcome once per invoice and labels sparse history as an early estimate", () => {
  const attempt = (invoice, status, day) => ({
    invoice, subscription: "target", occurredAt: new Date("2026-12-0" + day),
    status, amountInPaise: 49900
  });
  const rows = [attempt("a", "succeeded", 2), attempt("b", "succeeded", 3), attempt("a", "failed", 1)];
  expect(predictRisk(rows, "target", 49900, "sandbox")).toEqual({
    available: true, method: "early_estimate", environment: "sandbox",
    probability: 0.5, history: { invoices: 2, failures: 1 }
  });
});
