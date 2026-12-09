# Ledger billing and Jest walkthrough

## Aarush Bansal’s module

The billing backend stores user subscriptions, generates invoices, and handles calendar rules for renewals. It supports manual invoice generation through the dashboard and automatic generation through a scheduled server job. This module also includes application startup and deployment configuration.

## Architecture

```mermaid
flowchart LR
    Dashboard["React dashboard"] --> Client["API client"]
    Client --> Server["Express server"]
    Server --> Auth["Authentication middleware"]
    Auth --> Routes["Subscription and invoice routes"]
    Server --> Scheduler["Scheduled automatic invoice job"]
    Routes --> Models["Mongoose models"]
    Scheduler --> Models
    Models --> Database["MongoDB"]
```

| File | Role and connections |
| --- | --- |
| [Subscription model](../backend/models/Subscription.js) | Stores the owner, price in paise, billing mode, billing interval, current period, next renewal date, and reminder settings. Its price and dates feed invoice generation. |
| [Subscription routes](../backend/routes/subscriptions.js) | Scope queries to the authenticated owner and handle creation, price edits, plan changes, renewal check-ins, and cancellation. Plan changes update the subscription and can create adjustment records and invoices. |
| [Plan change model](../backend/models/PlanChange.js) | Records previous and new plans, the fraction of the billing period remaining, and any resulting charge or credit. It can refer to a proration invoice. |
| [Invoice model](../backend/models/Invoice.js) | Stores amount, billing period, due date, payment status, and retry metadata. A unique compound index prevents duplicate invoices for the same subscription and billing period. |
| [Invoice routes](../backend/routes/invoices.js) | List invoices, return invoice details and history, and handle manual invoice generation. The generate endpoint derives the amount from the stored subscription and rejects an existing period. |
| [Automatic invoice service](../backend/services/automatic-invoices.js) | Calculates renewal dates, recognizes exact sandbox renewal periods, and inserts automatic invoices for eligible subscriptions. It advances the subscription date in the same transaction as the invoice write. |
| [Express server](../backend/server.js) | Connects to MongoDB, initializes model indexes, serves React and the API, runs billing jobs, and exposes the health endpoint. |
| [Render configuration](../render.yaml) and [Dockerfile](../Dockerfile) | Describe application build and startup. Render uses the health endpoint. The Docker build separates frontend compilation from the production runtime. |
| [Environment template](../backend/.env.example), [package manifest](../package.json), and [lockfile](../package-lock.json) | Document configuration names, define development and production commands, and pin resolved dependencies for repeatable installs. |

### Example billing workflow

1. A user creates a ₹499 monthly subscription due 26 December. The dashboard calls the subscription route, which saves the record under that user.
2. When automatic invoicing is enabled, the scheduled job reads the stored price of 49,900 paise and inserts an open invoice for 26 December to 26 January. Manual invoice generation instead starts at `POST /api/invoices/generate`.
3. Automatic billing uses an upsert to keep an existing matching invoice. The compound index also protects against duplicates. The automatic job saves the invoice and advances the subscription date in the same transaction.
4. The payment module records the result when a payment is attempted. The dunning module handles eligible retries after failure.

Ledger supports Ledger-billed subscriptions, externally billed subscriptions that Ledger tracks, and Stripe sandbox subscriptions for demonstrations.

## Run the tests

From the repository root, run `npm ci` and then `npm test`. On Windows PowerShell, use `npm.cmd ci` and `npm.cmd test` if needed. The suites use local fixtures and mocks, so they run without a live MongoDB, Stripe, or email connection.

| Team member | Suite | Cases |
| --- | --- | --- |
| Aarush Bansal | [Billing](../tests/aarush-billing.test.cjs) | 5 |
| Aditya Kaushik | [Authentication](../tests/aditya-auth.test.cjs) | 5 |
| Adityansh | [Receipt parsing](../tests/adityansh-receipts.test.cjs) | 5 |
| Arun Kumar | [Payments and risk](../tests/arun-payments.test.cjs) | 5 |

### Aarush’s five cases

1. **Monthly renewal at month end.** A 31 January 2026 renewal advances to 28 February. The date helper clamps the day to February’s last valid day.
2. **Yearly renewal from a leap day.** A 29 February 2024 renewal advances to 28 February 2025.
3. **Exact sandbox renewal.** The correct interval qualifies. A proration invoice, a canceled subscription, and an incorrect end date are rejected.
4. **Duplicate protection.** The test checks the unique schema index for subscription and period. Running a concurrent-write test against MongoDB would verify index enforcement at runtime.
5. **Automatic invoice workflow.** Mocked database methods verify the stored amount, correct dates, upsert, and shared transaction session when the subscription advances.

To demonstrate a failure, run `npm test -- aarush-billing -t "monthly billing clamps"`. Temporarily change the expected date from `2026-02-28` to `2026-02-27` to show Jest’s expected and received values. Restore the expected date after the demonstration. To demonstrate regression detection, keep the expectation and temporarily remove date clamping in a local copy. The calculation returns 3 March, and the test fails.
