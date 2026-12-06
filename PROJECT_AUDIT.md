# Ledger project audit

**Reviewed 6 December 2026.** This update compares the original requirements with the React application and the published GitHub repository at `d53ef2a`. The latest application release is `cdd33e8`. The later GitHub commit updated the README only. [Open the live Ledger](https://ledger-billing.onrender.com/)

Ledger runs a React and Vite frontend with an Express API, MongoDB storage, and background billing jobs. Signed-in users can track subscriptions, record external renewals, split costs, and review billing reports. Stripe Checkout, payment webhooks, and automated payment retries run in the Stripe sandbox. Tracked services such as Spotify are billed by their own providers.

## Current requirement coverage

| Phase | Status | Current implementation and evidence |
| --- | --- | --- |
| 1. Project audit | Completed | The original inspection is preserved below. This review checks the current source, published revision, and earlier verification results. |
| 2. Registration and login | Completed | Public sign-up requires ownership of a supported email address before creating a user. A short-lived pending registration stores the password hash until verification. Login still requires a password and a separate one-time email code. Live checks confirmed domain rejection, account creation only after the code, replay denial, session restoration, and logout. Wrong, expired, and replacement code handling were tested with isolated records. |
| 3. Email | Completed | Ledger uses environment-configured email delivery and records provider acceptance. Live inbox receipt was confirmed for login codes, the welcome email, and a scheduled shared-plan reminder. Renewal and failed-payment templates, configurable instructions, provider error handling, and resend limits are in source. |
| 4. Admin | Implemented, partial live verification | Role checks protect the admin routes. Admins can search, filter, inspect, create, update, and delete users with confirmation. The API protects the current and last administrator. Live checks confirmed denial to anonymous and ordinary users. A complete admin CRUD and deletion-protection pass was not rerun on Render. |
| 5. Payment failure prediction | Implemented, data-dependent | The model uses verified payment outcomes and time-ordered evaluation. Ledger shows contributing factors when it has a validated result and labels limited-history estimates. Reports and payment/retry history were checked on Render. No held-out performance result was established for real payments on the current deployment. |
| 6. Presentation enhancements | Partial | Stripe sandbox webhooks, configurable billing emails with risk-based advice, billing analytics, and admin retry settings are implemented. Automated checks were run during development. A repeatable automated billing and authentication suite is absent from the published repository. |
| 7. Dummy data removal | Completed for the current application | New accounts start with empty billing records. Dashboard figures come from MongoDB. Stripe sandbox records are labeled and excluded from real spending. Mock payment paths are opt-in for development. Older database rows seeded by the original app require manual identification. |
| 8. Existing billing functionality | Implemented, partial live verification | Ownership, billing-period validation, and exact-period duplicate protection are in the API. Live checks exercised subscription creation and archiving, split amounts, a price change, a fresh Stripe sandbox checkout and processed webhook, and the recorded history of a failed checkout and successful retry. The fresh test checkout exposed the card metadata issue below. |
| 9. Complete testing | Partial | Isolated code and HTTP checks, a React build, and targeted Render browser and API checks passed. The release lacks a checked-in end-to-end regression suite and a single command to rerun all checks. A full live matrix for admin writes, invoice edge cases, and model evaluation was not rerun. |
| 10. README and team handoff | Partial | The README covers the project, setup, deployment, environment, billing, AI, APIs, and manual verification. The team handoff file exists with assignments pending confirmation. Its module map needs the newer email-first registration and shared-split features. |

## Current modules and files

| Module | Main files |
| --- | --- |
| Public pages and React shell | `src/main.jsx`, `src/PublicSite.jsx`, `src/Footer.jsx`, `shared/public-site.json`, `vite.config.mjs` |
| Registration, sessions, and access | `src/Auth.jsx`, `backend/routes/auth.js`, `backend/middleware/auth.js`, `backend/middleware/rate-limit.js`, `backend/models/PendingRegistration.js`, `backend/models/AuthSession.js` |
| Subscription tracking and invoicing | `src/Dashboard.jsx`, `src/TrackedRenewal.jsx`, `src/ReceiptImport.jsx`, `backend/routes/subscriptions.js`, `backend/routes/invoices.js`, `backend/services/automatic-invoices.js` |
| Payment recovery | `backend/services/stripe-payments.js`, `backend/routes/stripe-webhook.js`, `backend/services/dunning.js`, `backend/services/retry-policy.js` |
| Admin and email | `src/Admin.jsx`, `backend/routes/admin.js`, `backend/services/email.js`, `backend/services/billing-notices.js`, `backend/routes/contact.js` |
| Shared subscription costs | `src/SharedSplit.jsx`, `backend/routes/shared-splits.js`, `backend/services/shared-splits.js`, `backend/models/SharedSplit.js` |
| AI and reports | `src/Reports.jsx`, `src/PaymentTimeline.jsx`, `src/PaymentRisk.jsx`, `backend/routes/analytics.js`, `backend/services/billing-report.js`, `backend/services/payment-risk.js` |
| Deployment | `render.yaml`, `backend/server.js`, `backend/services/render-keepalive.js`, `backend/.env.example` |

## Verification and remaining work

- **Live service.** Render returned HTTP 200 and reported MongoDB connected on 6 December 2026. Earlier release checks passed 16 public-page, API, health, and access-control checks. The first 14-minute self-ping was observed in Render logs.
- **Authentication and email.** The deployed sign-up rejected the reported unsupported domain, sent a code to a test inbox, created the test account only after verification, and denied reuse. A separate live test exercised the welcome email and a scheduled white, bill-style reminder. Temporary test accounts were removed and test subscriptions were archived.
- **Stripe and billing.** A fresh ₹100 sandbox checkout was marked paid after the signed webhook. Ledger did not save the masked card metadata for that checkout even though Stripe returned it. The invoice and payment are correct. That payment is missing from the **Most-used card** ranking. Card metadata capture is the known reporting issue to verify and repair.
- **Tests and handoff.** Restore a repeatable billing and authentication test suite, run the remaining admin and billing edge cases, and update [TEAM_CONTRIBUTION.md](TEAM_CONTRIBUTION.md) for the newer modules. The team still needs to confirm assignments. Refer to the [README testing checklist](README.md#testing) for current manual checks.
- **Operational dependencies.** Scheduled jobs require a running Render instance and working MongoDB and email connections. The self-ping runs while the instance is active. Stripe payment verification requires working sandbox credentials and a valid webhook secret. Validated failure estimates require sufficient verified payment history.

## Original pre-implementation audit

### Presentation supplied after the audit

Slide 8, **Future Scope — Planned Enhancements**, specifies Stripe or Razorpay sandbox payment integration with webhook-driven updates, renewal and failed-payment emails with configurable templates and AI, billing analytics for outstanding invoices and recovery, automated billing and authentication tests, and an administrator interface for retry intervals and attempt limits. The attachment resolved the Phase 6 dependency. The user also requested a React migration after the audit. The tables below preserve the original baseline. See the README for the current architecture and verification commands.

### Original project structure

Ledger uses static HTML, CSS, and browser JavaScript with a Node.js, Express, and Mongoose API. `index.html`, `login.html`, `dashboard.html`, and `profile.html` load the corresponding files in `css/` and `js/`. `js/api.js` supplies the browser API client. Five root-level `*-test.html` pages provide manual billing exercises. `backend/server.js` loads environment configuration, mounts the API routes, connects to MongoDB, and schedules due retries. Business logic lives in `backend/routes/` and `backend/services/dunning.js`. The six Mongoose models cover users, subscriptions, invoices, plan changes, payment attempts, and webhook events. `backend/scripts/` contains standalone billing inspection and repair utilities. Authentication middleware is duplicated inside route modules.

### Features already implemented at the baseline

- Registration API normalizes email, validates basic input, hashes passwords with `bcryptjs`, and writes users to MongoDB. It checks for duplicate emails and handles duplicate-key errors. `User.js` defines a unique email index and excludes passwords from ordinary queries.
- Password login verifies a bcrypt hash and returns a one-day JWT. Profile read and update routes restrict access to the account identified by the bearer token.
- Subscription routes read and cancel subscriptions, list available plans, calculate proration, and store plan change history. Subscription, invoice, payment, and dunning queries generally use the authenticated account ID as an ownership filter.
- Invoice routes generate and query invoices, including subscription billing history. The schema and route enforce ordered period dates. An exact-period duplicate check and a unique compound index cover duplicate invoices for the same subscription and date pair.
- Payment attempts are stored in MongoDB. Failures can mark invoices and subscriptions past due and start retries. Successful attempts stop retries and can reactivate a past-due subscription. The scheduler checks every minute and the retry service implements days 1, 3, 5, and 7.
- A shared-secret mock webhook accepts payment outcomes, logs events, and handles duplicate event IDs. The account dashboard fetches subscriptions and invoice history from the API. It already has loading, empty, and error states.

### Original implementation gaps

The baseline used password-only sessions and simulated payment outcomes. The project added email verification, server-backed sessions, an admin interface, and payment failure prediction after that review. The original dashboard also seeded sample subscriptions into empty accounts. The React migration replaced that behavior with owner-scoped creation and empty states. Slide 8 arrived after the baseline review and provided the scope for the billing enhancements.

### Original demo data and placeholders

| Location | Finding |
| --- | --- |
| `backend/routes/subscriptions.js` | `GET /api/subscriptions` calls `ensureDemoSubscriptions`, which inserts five branded subscriptions with calculated sample dates. Plan selection uses a separate hardcoded catalog. |
| `backend/scripts/` | Billing audit and repair tools target hardcoded record IDs or named demo subscriptions. `repair-youtube-billing.js` can insert a demo invoice. The scripts are standalone and are absent from the application startup path. |
| `index.html`, `js/landing.js` | Landing page contains a sample revenue total, example transaction details, randomized revenue movement, and scripted events. |
| `login.html`, `js/login.js` | Login screen displays a sample MRR ticker and randomly styled dots. No automatic login as a demo account was found. |
| `profile.html`, `js/profile.js` | Profile HTML displays a sample name, email, phone, membership date, plan count, masked card, and failed-payment count. The API replaces editable account fields after loading. Static badges and billing figures remain. |
| `dashboard.html`, `js/dashboard.js` | Totals and summary use fetched subscriptions and the detail history uses invoice data. The mini-strips use fixed status-dependent colors that can look like individual historical results. The dashboard total includes trialing subscriptions while the API total counts only active subscriptions. |
| `backend/routes/payments.js`, `backend/routes/webhooks.js`, `backend/services/dunning.js` | Manual, webhook, and scheduled outcomes are persisted with the `mock` provider. A persisted simulation still represents a simulated transaction. |
| Root-level `*-test.html` pages | Explicitly labeled manual exercises for invoices, payments, dunning, plan changes, and mock webhooks. Several write records and should be run against isolated test data. |

The application pages use inline icons and CSS decoration. The review found no standalone placeholder image assets in the project tree.

### Files originally expected to change

| Area | Files and purpose |
| --- | --- |
| Authentication and email | `backend/routes/auth.js`, `backend/models/User.js`, `backend/server.js`, `login.html`, `js/login.js`, `js/api.js`, and `css/login.css` for verified login, registration, revocable sessions, and email status. |
| Ownership and billing | `backend/routes/profile.js`, `subscriptions.js`, `invoices.js`, `payments.js`, and `dunning.js` for shared authenticated identity. Review `backend/routes/webhooks.js`, `backend/services/dunning.js`, and billing models for consistent outcome provenance, state transitions, and preserved billing constraints. |
| Application data and empty states | `index.html`, `js/landing.js`, `dashboard.html`, `js/dashboard.js`, `css/dashboard.css`, `profile.html`, `js/profile.js`, and `css/profile.css` for real records and empty states. Review the standalone scripts and manual test pages for isolated operation without fixed application IDs. |
| Project configuration | `package.json`, `package-lock.json` if dependencies change, and `README.md` for repeatable setup and testing. |

### Files originally expected to be added

- Shared authentication and role middleware, persisted OTP challenge and session state, email service and templates, a safe administrator bootstrap entry point, an admin route and browser page, a payment-risk model service and route, and automated tests with isolated fixtures.
- A secret-free example environment file and ignore rules for local secrets and dependency directories. `TEAM_CONTRIBUTION.md` for the team handoff.
- Future Enhancements files depend on the slide.

### Original risks and dependencies

- Existing JWTs contain an account identifier and have no OTP-backed session requirement. Every protected route must enforce the new session contract to make OTP mandatory. Profile email updates also affect the destination of future login challenges.
- The workspace contains a local `backend/.env` and pre-existing staged, modified, and untracked files. The environment file was excluded from inspection. Preserve existing changes and use isolated MongoDB and controlled email delivery for verification.
- Existing demo rows may look like ordinary records because automatic insertion does not tag them. Removing identifiable sample fixtures and preventing new inserts can be done independently of any deletion of existing data.
- Payment, invoice, subscription, and webhook state changes are made in separate writes. Concurrent outcomes, scheduler overlap, partial failure, and retried webhook events need regression coverage. The webhook currently updates invoices without applying the same subscription status transitions or period-start check as manual attempts.
- The payment models and code currently support mock outcomes only. Genuine historical labels depend on an available production-like data source. A report can only describe the predictive performance observed on suitable held-out data.
- Email requires a configured provider and a verified sender for live delivery checks. Admin provisioning requires an explicit authorized mechanism. The slide is the sole source for Phase 6 scope.

### Baseline verification

- `node --check` passed for all 26 JavaScript files in `backend/` and `js/`.
- Staged and unstaged `git diff --check` passed. Git emitted line-ending normalization warnings for existing files.
- `npm test` reported a missing `test` script. No end-to-end, MongoDB, or email delivery tests were run during the audit.

### First implementation verification

- The React production build passed. The final test run passed 16 checks with an isolated MongoDB replica set, controlled provider responses, and a Chromium workflow test.
- The provider checks exercised Resend acceptance and rejection and Stripe sandbox checkout, retry dispatch, and signed webhook handling. Direct inbox delivery and a payment through the actual Stripe sandbox require configured provider credentials.
- The new application starts with an empty billing workspace. Existing demo subscriptions inserted by the old route lack a marker that by itself distinguishes them from genuine records.
