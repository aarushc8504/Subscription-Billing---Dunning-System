# Ledger project audit

This audit describes the existing working tree. Feature status is based on source inspection. The verification section records the baseline checks that actually ran.

## Presentation supplied after the audit

Slide 8, **Future Scope — Planned Enhancements**, specifies Stripe or Razorpay sandbox payment integration with webhook-driven updates, renewal and failed-payment emails with configurable templates and AI, billing analytics for outstanding invoices and recovery, automated billing and authentication tests, and an administrator interface for retry intervals and attempt limits. The attachment resolved the Phase 6 dependency. The user also requested a React migration after the audit. The tables below preserve the original baseline. See the README for the current architecture and verification commands.

## Project structure

Ledger uses static HTML, CSS, and browser JavaScript with a Node.js, Express, and Mongoose API. `index.html`, `login.html`, `dashboard.html`, and `profile.html` load the corresponding files in `css/` and `js/`. `js/api.js` supplies the browser API client. Five root-level `*-test.html` pages provide manual billing exercises. `backend/server.js` loads environment configuration, mounts the API routes, connects to MongoDB, and schedules due retries. Business logic lives in `backend/routes/` and `backend/services/dunning.js`. The six Mongoose models cover users, subscriptions, invoices, plan changes, payment attempts, and webhook events. `backend/scripts/` contains standalone billing inspection and repair utilities. Authentication middleware is duplicated inside route modules.

## Already implemented in source

- Registration API normalizes email, validates basic input, hashes passwords with `bcryptjs`, and writes users to MongoDB. It checks for duplicate emails and handles duplicate-key errors. `User.js` defines a unique email index and excludes passwords from ordinary queries.
- Password login verifies a bcrypt hash and returns a one-day JWT. Profile read and update routes restrict access to the account identified by the bearer token.
- Subscription routes read and cancel subscriptions, list available plans, calculate proration, and store plan change history. Subscription, invoice, payment, and dunning queries generally use the authenticated account ID as an ownership filter.
- Invoice routes generate and query invoices, including subscription billing history. The schema and route enforce ordered period dates. An exact-period duplicate check and a unique compound index cover duplicate invoices for the same subscription and date pair.
- Payment attempts are stored in MongoDB. Failures can mark invoices and subscriptions past due and start retries. Successful attempts stop retries and can reactivate a past-due subscription. The scheduler checks every minute and the retry service implements days 1, 3, 5, and 7.
- A shared-secret mock webhook accepts payment outcomes, logs events, and handles duplicate event IDs. The account dashboard fetches subscriptions and invoice history from the API. It already has loading, empty, and error states.

## Requirement coverage

| Phase | Status | Findings and remaining work |
| --- | --- | --- |
| 1. Project audit | Completed | Reviewed frontend pages and styles, browser scripts, backend routes and services, Mongoose models, maintenance scripts, and manual test pages. |
| 2. Registration and login | Partial | Add a registration form, confirm-password validation, and complete input bounds including the bcrypt byte limit. Registration and password login both issue JWTs immediately today. Add an email challenge with expiry, a single-use atomic verification step, resend limits, and brute-force protection. Consolidate bearer checks and reject pre-OTP sessions. The client currently restores by checking local storage and logs out by clearing it. Server-backed restoration and revocation are missing. |
| 3. Email | Missing | No email provider, templates, welcome email, login OTP email, or delivery status handling was found. Add environment-based configuration and distinguish provider acceptance from confirmed delivery or failure. |
| 4. Admin | Missing | No role field, authorized bootstrap path, role middleware, admin API, or admin page was found. Add user listing, search, filters, account details, create, update, and confirmed deletion. Safeguard the current and last admin and prevent self-promotion. Decide how account deletion treats linked billing records. |
| 5. Payment failure prediction | Missing | No model, training data pipeline, evaluation, prediction route, or UI was found. Existing payment outcomes are recorded by simulated paths, so they cannot stand in for genuine outcomes. A predictor needs provenance-aware training data, time-ordered features and evaluation, low/medium/high output with contributing factors, and an unavailable state for invalid or insufficient data. Document the final model, preprocessing, training, evaluation, prediction, and limitations after inspecting usable data. |
| 6. Future Enhancements | Blocked | No presentation or slide contents were found in the project, its parent project folder, local Git history, or the nearby Desktop presentation search. The slide is required to identify the promised work. |
| 7. Dummy data removal | Partial | Login requires credentials. The main dashboard reads database records, but the subscription read route inserts demo rows for accounts without subscriptions. The landing, login, profile, dashboard mini-strips, and standalone scripts still contain sample values. Add an owner-scoped subscription creation path and connect it to the empty state. Keep development fixtures opt-in and preserve genuine records during any cleanup. |
| 8. Existing billing functionality | Partial | Billing and ownership paths are present. Subscription creation is missing, payment outcomes use a mock provider, and webhook behavior differs from the payment route. Verify subscription management, invoices, attempts, dunning, retry and recovery, webhooks, period validation, duplicates, and ownership against the new authentication once implemented. |
| 9. Complete testing | Partial | Five manual billing test pages exist. There is no `npm test` script or automated suite. Coverage still needed for registration and email outcomes; passwords, OTP expiry, reuse, resend, logout and restoration; admin access and CRUD; prediction inputs and explanations; user isolation and database-backed billing and dashboard workflows. |
| 10. README and team handoff | Missing | The README consists of a title. It needs setup, environment, MongoDB and email configuration, auth and admin behavior, AI, API, and tests. `TEAM_CONTRIBUTION.md` is absent and should map modules, files, dependencies, and test responsibilities with assignments marked for team confirmation. |

## Demo data and placeholders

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

## Existing files expected to change

| Area | Files and purpose |
| --- | --- |
| Authentication and email | `backend/routes/auth.js`, `backend/models/User.js`, `backend/server.js`, `login.html`, `js/login.js`, `js/api.js`, and `css/login.css` for verified login, registration, revocable sessions, and email status. |
| Ownership and billing | `backend/routes/profile.js`, `subscriptions.js`, `invoices.js`, `payments.js`, and `dunning.js` for shared authenticated identity. Review `backend/routes/webhooks.js`, `backend/services/dunning.js`, and billing models for consistent outcome provenance, state transitions, and preserved billing constraints. |
| Application data and empty states | `index.html`, `js/landing.js`, `dashboard.html`, `js/dashboard.js`, `css/dashboard.css`, `profile.html`, `js/profile.js`, and `css/profile.css` for real records and empty states. Review the standalone scripts and manual test pages for isolated operation without fixed application IDs. |
| Project configuration | `package.json`, `package-lock.json` if dependencies change, and `README.md` for repeatable setup and testing. |

## New files expected

- Shared authentication and role middleware, persisted OTP challenge and session state, email service and templates, a safe administrator bootstrap entry point, an admin route and browser page, a payment-risk model service and route, and automated tests with isolated fixtures.
- A secret-free example environment file and ignore rules for local secrets and dependency directories. `TEAM_CONTRIBUTION.md` for the team handoff.
- Future Enhancements files depend on the slide.

## Risks and dependencies

- Existing JWTs contain an account identifier and have no OTP-backed session requirement. Every protected route must enforce the new session contract to make OTP mandatory. Profile email updates also affect the destination of future login challenges.
- The workspace contains a local `backend/.env` and pre-existing staged, modified, and untracked files. The environment file was excluded from inspection. Preserve existing changes and use isolated MongoDB and controlled email delivery for verification.
- Existing demo rows may look like ordinary records because automatic insertion does not tag them. Removing identifiable sample fixtures and preventing new inserts can be done independently of any deletion of existing data.
- Payment, invoice, subscription, and webhook state changes are made in separate writes. Concurrent outcomes, scheduler overlap, partial failure, and retried webhook events need regression coverage. The webhook currently updates invoices without applying the same subscription status transitions or period-start check as manual attempts.
- The payment models and code currently support mock outcomes only. Genuine historical labels depend on an available production-like data source. A report can only describe the predictive performance observed on suitable held-out data.
- Email requires a configured provider and a verified sender for live delivery checks. Admin provisioning requires an explicit authorized mechanism. The slide is the sole source for Phase 6 scope.

## Baseline verification

- `node --check` passed for all 26 JavaScript files in `backend/` and `js/`.
- Staged and unstaged `git diff --check` passed. Git emitted line-ending normalization warnings for existing files.
- `npm test` reported a missing `test` script. No end-to-end, MongoDB, or email delivery tests were run during the audit.

## Verification after implementation

- The React production build passed. The final test run passed 16 checks with an isolated MongoDB replica set, controlled provider responses, and a Chromium workflow test.
- The provider checks exercised Resend acceptance and rejection and Stripe sandbox checkout, retry dispatch, and signed webhook handling. Direct inbox delivery and a payment through the actual Stripe sandbox require configured provider credentials.
- The new application starts with an empty billing workspace. Existing demo subscriptions inserted by the old route lack a marker that by itself distinguishes them from genuine records.
