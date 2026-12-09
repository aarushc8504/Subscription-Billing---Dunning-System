let parseReceipt;
beforeAll(async () => {
  ({ parseReceipt } = await import("../src/receipt-parser.mjs"));
});

test("Netflix receipt tables provide the total, service start, and monthly cadence", () => {
  const receipt = [
    "Netflix", "| Service Period | Total |", "| --- | --- |",
    "| 03/11/26—02/12/26 | ₹649 |", "| **TOTAL** | **₹649** |"
  ].join("\n");
  expect(parseReceipt(receipt)).toEqual({
    provider: "netflix", planName: "", price: "649", billingInterval: "month",
    currentPeriodStart: "2026-11-03", nextBillingDate: ""
  });
});

test("an explicit renewal amount wins over a one-time total", () => {
  expect(parseReceipt("Spotify\nRenewal amount: ₹229.00\nTotal paid: ₹299.00").price).toBe("229.00");
});

test("annual plans and explicit renewal dates populate the intended fields", () => {
  const receipt = "Amazon Prime\nPlan: Annual Membership\nBilling frequency: Yearly\nAnnual charge: INR 1,499\nNext payment date: 26 Jan 2027";
  expect(parseReceipt(receipt)).toMatchObject({
    provider: "prime-video", planName: "Annual Membership", billingInterval: "year",
    price: "1499", nextBillingDate: "2027-01-26"
  });
});

test("conflicting totals are left blank for manual review", () => {
  expect(parseReceipt("Spotify\nTotal: ₹99\nTotal: ₹129").price).toBe("");
});

test("the selected provider is retained and an impossible renewal date is ignored", () => {
  expect(parseReceipt("Receipt\nNext billing date: 31/02/2027", "spotify")).toMatchObject({
    provider: "spotify", nextBillingDate: ""
  });
});
