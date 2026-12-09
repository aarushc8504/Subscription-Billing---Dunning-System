const mongoose = require("mongoose");
const Invoice = require("../backend/models/Invoice");
const Subscription = require("../backend/models/Subscription");
const { followingBillingDate, coversSandboxRenewal, generateAutomaticInvoices } =
  require("../backend/services/automatic-invoices");

afterEach(() => jest.restoreAllMocks());

test("monthly billing clamps a January 31 renewal to February 28", () => {
  expect(followingBillingDate(new Date("2026-01-31"), "month")).toEqual(new Date("2026-02-28"));
});

test("yearly billing clamps a leap-day renewal to February 28", () => {
  expect(followingBillingDate(new Date("2024-02-29"), "year")).toEqual(new Date("2025-02-28"));
});

test("only an exact sandbox renewal period qualifies; proration and canceled plans do not", () => {
  const sub = { billingMode: "demo", status: "active", billingInterval: "month", nextBillingDate: new Date("2026-12-26") };
  const invoice = { billingPeriodStart: sub.nextBillingDate, billingPeriodEnd: new Date("2027-01-26") };
  expect(coversSandboxRenewal(sub, invoice)).toBe(true);
  expect(coversSandboxRenewal(sub, { ...invoice, description: "Sandbox demo · Proration - upgrade" })).toBe(false);
  expect(coversSandboxRenewal({ ...sub, status: "canceled" }, invoice)).toBe(false);
  expect(coversSandboxRenewal(sub, { ...invoice, billingPeriodEnd: new Date("2027-01-27") })).toBe(false);
});

test("the invoice schema enforces one invoice per subscription and billing period", () => {
  expect(Invoice.schema.indexes()).toContainEqual([
    { subscription: 1, billingPeriodStart: 1, billingPeriodEnd: 1 },
    expect.objectContaining({ unique: true })
  ]);
});

test("automatic billing inserts the stored price once per period and advances the date in the same transaction", async () => {
  const session = {};
  const start = new Date("2026-12-26");
  const end = new Date("2027-01-26");
  const now = new Date("2026-12-27");
  const sub = { id: "sub", _id: "sub", user: "owner", name: "Hosting", priceInPaise: 49900,
    billingInterval: "month", nextBillingDate: start, save: jest.fn().mockResolvedValue(undefined) };
  jest.spyOn(Subscription, "find").mockReturnValue({
    select: () => ({ cursor: async function* () { yield sub; } })
  });
  const findCurrent = jest.spyOn(Subscription, "findOne").mockReturnValue({ session: jest.fn().mockResolvedValue(sub) });
  jest.spyOn(mongoose.connection, "transaction").mockImplementation(work => work(session));
  const upsert = jest.spyOn(Invoice, "updateOne").mockResolvedValue({ acknowledged: true });

  await generateAutomaticInvoices(now);

  expect(findCurrent).toHaveBeenCalledWith(expect.objectContaining({
    _id: sub.id, nextBillingDate: start, autoInvoice: true, status: "active", billingMode: "ledger"
  }));
  expect(upsert).toHaveBeenCalledTimes(1);
  expect(upsert).toHaveBeenCalledWith(
    { user: "owner", subscription: "sub", billingPeriodStart: start, billingPeriodEnd: end },
    { $setOnInsert: { description: "Hosting subscription billing", amountInPaise: 49900,
      currency: "INR", dueDate: start, status: "open" } },
    { upsert: true, session }
  );
  expect(sub.currentPeriodStart).toEqual(start);
  expect(sub.nextBillingDate).toEqual(end);
  expect(sub.save).toHaveBeenCalledWith({ session });
});
