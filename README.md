# Ledger

Ledger is a web app that brings recurring bills, shared subscription costs, and payment history into one dashboard. It answers everyday questions such as which plans renew this month, how much they cost, and who still owes their share of a group plan.

Ledger also demonstrates the billing workflow behind a subscription service. You can generate an invoice, pay it in the Stripe sandbox, and follow a failed payment from the first decline to recovery. That follow-up process is called **dunning**. Ledger records each attempt, schedules retries when a test payment method is available, and shows the outcome in the invoice’s activity history.

[Open the live Ledger](https://ledger-billing.onrender.com/)

[Local setup](#local-setup) · [Billing and Stripe sandbox](#billing-and-stripe-sandbox) · [AI billing report](#ai-billing-report) · [Deployment](#render-deployment) · [REST API](#rest-api) · [Testing](#testing)

## What you can do

- **Track renewals.** Add a monthly or yearly subscription using your provider’s receipt, set the next billing date, and turn on email reminders. Record when you paid and keep a history of previous renewals.
- **Split a family plan.** If four people share a ₹600 plan, Ledger calculates ₹150 per person, including the owner. Each unpaid friend can receive a bill-style email with their amount, payment deadline, coverage dates, and the owner’s payment instructions.
- **Review spending and risk.** Compare monthly and yearly spending, see which subscriptions cost the most, and review successful payments, failures, and recoveries. Ledger uses verified payment history to estimate failure risk when sufficient data is available.
- **Manage the billing workspace.** Sign up by verifying your email. Administrators can manage user accounts, set retry schedules, and change billing email templates.

## Technology

| Area | Stack |
| --- | --- |
| Frontend | React, Vite |
| API and storage | Node.js, Express, MongoDB, Mongoose |
| Authentication | bcryptjs password hashing, email codes, JWT sessions backed by MongoDB |
| Billing and scheduling | Stripe Checkout, PaymentIntents, signed webhooks, node-cron |
| Transactional email | Resend, Gmail API, or Gmail SMTP |

## Local setup

Use Node.js 22.13 or newer and a MongoDB replica set. A MongoDB Atlas cluster or a single-node local replica set works for development. Ledger uses transactions for verified sign-up, Stripe payment recording, and administrator deletion.

1. Open a terminal in the project directory containing `package.json` and run `npm ci`.
2. Copy [`backend/.env.example`](backend/.env.example) to `backend/.env` and fill in the [environment settings](#environment), including a transactional email provider for sign-up and sign-in codes.
3. Connect to Atlas or start a local MongoDB replica set. For a local installation, create a data directory and start the server in its own terminal.

   ```sh
   mongod --dbpath "<data-directory>" --bind_ip 127.0.0.1 --port 27017 --replSet rs0
   ```

   Initialize the replica set once in another terminal, then use the example MongoDB URI after the node becomes primary.

   ```sh
   mongosh --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"
   ```

4. Build and start Ledger, then open [localhost:5000](http://localhost:5000) or the port configured in `backend/.env`.

   ```sh
   npm run build
   npm start
   ```

For frontend development, run `npm run dev` and `npm run dev:web` in separate terminals, then open the URL printed by Vite. Set `LEDGER_API_ORIGIN` in the Vite terminal if the API uses a different origin. After a clean start, the dashboard shows records as users add them.

When reusing a database from an older project version, review legacy seeded subscriptions before using the records for reporting.

## Environment

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string including the database and replica set. |
| `JWT_SECRET` | Random secret of at least 32 bytes. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and keep it in the environment file. |
| `PORT` | Express port. Defaults to 5000. |
| `RESEND_API_KEY` | Resend credential with permission to send email. |
| `EMAIL_FROM` | Sender address on a domain configured in Resend. A display name is optional. |
| `CONTACT_RECIPIENT` | Optional override for the server-side recipient of contact form messages. Defaults to the public support email in `shared/public-site.json`. |
| `EMAIL_PROVIDER` | Defaults to `resend`. Use `gmail-api` for Gmail over HTTPS or `gmail` for Gmail SMTP on a host that permits outbound SMTP. |
| `GMAIL_SMTP_USER`, `GMAIL_APP_PASSWORD` | Gmail sender and Google-generated app password. Required when Gmail is selected. |
| `GMAIL_API_USER` | Gmail address that authorizes and sends Ledger emails in `gmail-api` mode. |
| `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `GMAIL_OAUTH_REFRESH_TOKEN` | OAuth credentials required in `gmail-api` mode. |
| `PUBLIC_APP_URL` | Browser origin for Stripe checkout return links. Match the hostname and port the browser uses for Ledger. |
| `STRIPE_SECRET_KEY` | Stripe sandbox secret key beginning with `sk_test_`. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret of the Stripe webhook or the local Stripe CLI listener. |
| `ENABLE_BILLING_EMAILS` | Set to `true` to send scheduled renewal and failed-payment messages. Welcome and OTP messages use the configured provider independently. |
| `ENABLE_RENDER_SELF_PING` | Set to `true` to enable the 14-minute self-ping using Render's `RENDER_EXTERNAL_URL`. Disabled by default. |
| `ENABLE_MOCK_PAYMENTS` | Development-only opt-in for legacy simulation endpoints and records. Defaults to `false` and is ignored in production. |
| `MOCK_WEBHOOK_SECRET` | Shared secret for the optional development webhook. |
| `MOCK_DUNNING_OUTCOME` | Optional development retry outcome, `success` or `failure`. |

## Email, authentication, and administration

The public Contact Us page sends submissions to the Ledger team through the configured email provider. The form requires no sign-in. The provider remains the sender and the visitor’s email is the reply address.

### Gmail API on Render

1. Enable the Gmail API in a Google Cloud project. Configure Google Auth Platform with an External audience and add the sending Gmail address as a test user for a temporary demo.
2. Create a Web application OAuth client. Add `https://developers.google.com/oauthplayground` as an authorized redirect URI. In [Google OAuth Playground](https://developers.google.com/oauthplayground), choose **Use your own OAuth credentials**, configure offline access, and authorize `https://www.googleapis.com/auth/gmail.send` as the sending Gmail account. Exchange the code for a refresh token.
3. Set `GMAIL_API_USER` and the three OAuth variables in Render's **Environment** settings, then set `EMAIL_PROVIDER=gmail-api` when deploying the supporting code. Keep all secrets in the server environment. Only the sending account needs Google authorization.
4. Confirm a Ledger sign-in code arrives at a separate inbox. Google refresh tokens issued in External Testing mode expire after seven days. Reauthorize before a later demo or follow Google's publishing requirements for ongoing use. [Google OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

### Sign-in and account management

Public registration validates the name, supported email domain, and matching passwords. Ledger holds a password hash and a time-limited challenge in a temporary registration record. It creates the account and starts a session after the person enters the email code. The unique email index prevents concurrent duplicates. Ledger sends a welcome email after the first successful sign-in and includes a link when a public HTTPS dashboard URL is configured. If the provider rejects the welcome email, Ledger can try again after another successful sign-in.

A correct password starts a challenge and sends a six-digit code. Codes expire after five minutes. Each challenge permits five invalid guesses and up to three resends, with at least 60 seconds between sends and a 15-minute overall deadline. A resend invalidates the previous code. Password and OTP endpoints also enforce database-backed rate limits. Only atomic consumption of a valid code can issue a JWT. The JWT references a one-day database session. React restores the session through the API and logout revokes it in MongoDB.

Register the first administrator through the normal flow. From a shell with authorized database access, run `npm run promote-admin -- <existing-account-email>`. Administrators sign in with OTP and access the **Admin** page. They can search, filter, add, inspect, update, and delete accounts. New accounts always start as users. Deletion requires typing the target’s email, revokes their sessions, and retains billing records. The API prevents self-deletion and protects the last administrator. The bootstrap command is the role assignment entry point.

Enable billing email jobs with `ENABLE_BILLING_EMAILS=true`. The scheduler considers renewals within three days and first payment failures from the previous seven days. It stores send status per renewal date or failed invoice and retries provider failures up to three attempts. Edit the subject and body of each event type in **Admin → Billing settings**. Supported fields are `{{name}}`, `{{subscription}}`, `{{date}}`, `{{amount}}`, and `{{advice}}`. A validated risk prediction can adjust the advice. Otherwise the template uses standard advice. Stripe test failures are labeled **Sandbox** in email.

## Billing and Stripe sandbox

### Tracking subscriptions

In **Dashboard → Add subscription**, choose a service such as Spotify or JioHotstar, or select **Browse more services** to search the catalog. For a real subscription, enter the amount and dates from your receipt and select monthly or yearly billing. Ledger includes yearly plans at one-twelfth of their annual amount in monthly billing. Use the provider link to open its account page or billing instructions.

The dashboard shows tracked renewals from three calendar days before the due date and keeps overdue entries visible until you record payment. Choose **Email me before renewal** on each tracked subscription to opt into one email per renewal. This opt-in is separate from `ENABLE_BILLING_EMAILS`, which controls automated billing notices for Ledger-managed invoices and subscriptions. Use **Not paid yet** to log a check-in without advancing the date. Starting on the billing date, **I paid → On the billing date** advances the renewal by its current billing interval. For a later payment, choose **On a different date** and enter the new billing date and monthly or yearly interval. Ledger starts the period on that date and calculates the next renewal. The subscription shows the history of your answers.

**Import receipt** accepts pasted text, a text file, or a PDF with selectable text. Ledger looks for a service name and labeled billing fields, including INR amounts, explicit renewal dates, and billing period start dates. Review the result and complete any blank fields before selecting **Create subscription**. The browser reads the receipt locally and sends only the reviewed subscription fields when you save. Use dates such as `26 Nov 2026`, `2026-11-26`, or `26/11/2026` in pasted billing text.

To demonstrate Stripe payments for a streaming example, choose a service and select **Use for sandbox demo**. Enter a test price and dates, then generate the labeled demo invoice and follow the sandbox steps below. Demo subscriptions are excluded from monthly billing totals and subscription counts. Use **Turn on sandbox emails** on a demo subscription to receive sandbox-labeled renewal reminders and failed-payment alerts. Sandbox email opt-in uses the configured email provider independently of `ENABLE_BILLING_EMAILS`.

Use **Edit price** to update the amount for future billing activity. Existing invoices, recorded payments, and saved splits retain their amounts. After canceling a subscription, choose **Delete subscription** to remove it from the list and status counts while retaining invoice and payment history.

### Invoices, retries, and notifications

Turn on **Automatic invoices** for an active Ledger-managed subscription to generate one invoice per due period. Open **Activity** on an invoice for payment attempts and recovery. **Calendar** lists upcoming invoices, renewals, and retries in IST. **Notifications** shows recent billing emails and whether the email provider accepted them.

### Testing with Stripe

1. Configure a Stripe sandbox key, the webhook signing secret, and `PUBLIC_APP_URL`.
2. Point your local Stripe CLI listener at Ledger. For port 5000, run `stripe listen --events payment_intent.succeeded,payment_intent.payment_failed --forward-to localhost:5000/api/webhooks/stripe` and use the signing secret it prints. [Stripe webhook setup](https://docs.stripe.com/webhooks)
3. Add a subscription and generate an invoice with a valid billing period. Open its sandbox checkout and use Stripe test card details. The browser return does not settle the invoice. Refresh billing after the signed webhook arrives. [Stripe testing](https://docs.stripe.com/testing)
4. To test automatic retries, use **Set up retry card** to save a Stripe test card, or select **Allow scheduled sandbox retries for this subscription** during a successful test checkout. If a subsequent payment fails, Ledger retries with the saved card once the retry is due and the existing Checkout session has expired. Without a saved method, the invoice shows **Needs a saved card** and the user can open a new checkout.

Stripe settlements verify the raw event signature, sandbox mode, associated invoice and account, amount, and currency. Payment recording, invoice and subscription state updates, and event deduplication run as a MongoDB transaction. Outstanding invoice figures and subscription counts come from MongoDB. The recovery rate is recovered invoices divided by invoices with a recorded failure. Development simulations are excluded from payment analytics.

Administrators configure 1–10 increasing retry days relative to the first failure. The default schedule is days 1, 3, 5, and 7. Each new failed invoice snapshots the active policy for consistent handling of in-progress retries. The scheduler polls every minute.

## Payment failure risk model

Ledger fits a regularized logistic regression against the signed-provider outcomes in an account’s historical payment data. It estimates whether the next invoice’s first checkout attempt will fail. The features are the log-transformed invoice amount, the prior first-attempt failure rate for that subscription, and the log-transformed number of consecutive prior failures. Payment rows are sorted by event occurrence, restricted to the account and one environment, and deduplicated to the first observed checkout outcome per invoice. Invalid rows and retry attempts are excluded. Same-time outcomes are added to history after their features are calculated.

Training uses the earliest 75% of eligible examples, and evaluation uses the later 25%, with timestamp ties kept together. The model standardizes feature values using the training data, learns coefficients by gradient descent, and compares held-out log loss to a constant training failure-rate baseline. It requires at least 32 eligible examples with both outcome classes represented in both splits. A subscription also needs at least three prior invoices with checkout outcomes. The prediction uses the current subscription price and its history. Risks are low below 35%, medium from 35% to below 65%, and high from 65%. The dashboard shows the strongest signed feature contributions as increases or decreases relative to the model’s training reference.

When verified payment history is too sparse or the classifier fails the holdout check, Ledger shows a low-confidence estimate using a Beta(1,1) prior and the subscription's first-attempt successes and failures. Without verified outcomes for that subscription, the estimate is unavailable. Stripe sandbox history produces estimates labeled for test payments. Mock development transactions are excluded.

## AI billing report

Open **AI Reports** while signed in. Switch between calendar months and years in IST, and between real activity and Stripe sandbox activity. The report adds successful Stripe payments and amounts saved with paid external renewal check-ins. Older check-ins without a saved amount count as paid records. Rankings use billing frequency and recorded spending because Ledger does not receive streaming usage data.

Payment outcomes count individual Stripe attempts, including retries. Card rankings use successful payments that have masked card metadata captured by Ledger. Historical records without those details remain unclassified. Outstanding amounts reflect unpaid invoices due in the selected period. The follow-up list covers overdue items and the next 30 days. The risk panel uses verified history through today, independently of the spending period, and labels early estimates separately from validated model results. Choose **Print / Save PDF** to export the selected report.

The payment and recovery timeline groups verified Stripe attempts by invoice and shows the latest outcome in the selected period. Expand an invoice to see its full history in the selected environment, including retries and recoveries that happened outside the selected dates. Paid external renewal check-ins appear as separate entries.

## Shared subscription splits

Open an active tracked subscription and expand **Split with friends**. Add up to nine friends. Ledger includes the subscription owner and divides the cost in whole paise. The owner can choose a due date up to 14 days before renewal and add repayment instructions.

Each renewal keeps its original amounts and member list. The owner records who paid, can select a recent renewal to review it, and can pause reminders. When enabled, the billing scheduler emails unpaid members on the due date and sends one follow-up two days later. Removed addresses stop receiving reminders. The email lists the full coverage period, the deadline to pay the owner, the recipient’s exact share, the plan cost, and the owner’s payment note. Ledger calculates the coverage end from the saved renewal date and monthly or yearly interval. Replies go to the owner.

The scheduler checks every five minutes and uses the configured transactional email provider. The provider must support delivery to your friends’ addresses.

## Render deployment

1. Connect this repository in Render and deploy the [Blueprint](render.yaml) from the deployment branch.
2. In the service’s **Environment** settings, provide a MongoDB Atlas replica-set URI, configure an email provider, and set the Stripe sandbox key.
3. In Stripe’s sandbox, add the service’s HTTPS URL followed by `/api/webhooks/stripe` as a webhook endpoint. Subscribe to `payment_intent.succeeded` and `payment_intent.payment_failed`, then set `STRIPE_WEBHOOK_SECRET` to the endpoint’s signing secret.
4. Open `/api/health` on the deployed service and confirm the database is connected. Ledger uses the Render hostname for Stripe Checkout returns unless you set `PUBLIC_APP_URL`.

Render's free service can sleep while idle. With `ENABLE_RENDER_SELF_PING=true`, the running service requests its own public `/api/health` endpoint every 14 minutes. Set this variable in the Render dashboard if the service was created manually. The self-ping pauses whenever Render stops the service, and automatic invoices, reminders, and retries resume once Render starts it again. For a sandbox demo, **Run scheduled retry now** exercises a retry without waiting for its scheduled date. [Render free service limits](https://render.com/docs/free)

## REST API

Authenticated endpoints require `Authorization: Bearer <JWT>`. Ownership checks apply to all account billing records. Admin endpoints also require the database account to have the administrator role.

| Method and path | Request or result |
| --- | --- |
| `GET /api/health` | API and MongoDB connection status. |
| `POST /api/auth/register` | Submit `name`, `email`, `password`, `confirmPassword`, and optional `phone`. Public sign-up accepts supported consumer mail domains (Gmail, Microsoft, Yahoo, iCloud, Proton Mail, AOL), `chitkara.edu.in`, and `sarasai.org`. Returns a verification challenge. |
| `POST /api/auth/register/verify` | Submit `challengeId` and a six-digit `code`. Creates the account and returns a session only after verification succeeds. |
| `POST /api/auth/register/resend` | Submit `challengeId`. Sends a replacement registration code if eligible. |
| `POST /api/contact` | Public endpoint. Submit `name`, `email`, `subject`, and `message`. Returns `202` on provider acceptance, `400` for invalid fields, `429` for rate limiting, or `503` if the provider cannot accept the email. |
| `POST /api/auth/login` | Submit `email` and `password`. Returns the challenge ID and timing. |
| `POST /api/auth/verify-otp` | Submit `challengeId` and six-digit `code` as text. Returns the JWT and user. |
| `POST /api/auth/resend-otp` | Submit `challengeId`. Sends a replacement code if eligible. |
| `GET /api/auth/session`, `POST /api/auth/logout` | Restore or revoke the current session. |
| `GET /api/profile`, `PATCH /api/profile` | Read or change `name`, `email`, and `phone`. |
| `GET /api/subscriptions`, `POST /api/subscriptions` | List or create subscriptions. Create expects `name`, `priceInPaise` per billing period, `currentPeriodStart`, and `nextBillingDate`. Set `billingInterval` to `month` (default) or `year` for any billing mode. Ledger derives a plan label from the interval unless an existing API caller supplies a plan name for a custom or sandbox subscription. Streaming shortcuts set `streamingProvider` and `billingMode` (`external` or `demo`). |
| `GET /api/subscriptions/:id/plans`, `PUT /api/subscriptions/:id/plans` | Read or replace the `plans` array of plan names and prices in paise. |
| `POST /api/subscriptions/:id/change-plan`, `GET /api/subscriptions/:id/changes` | Change to an alternative `planName` with proration or read plan changes. |
| `PATCH /api/subscriptions/:id/cancel` | Cancel a subscription. |
| `PATCH /api/subscriptions/:id/price` | Set `priceInPaise` for an active, trialing, or past-due subscription. |
| `PATCH /api/subscriptions/:id/renewal-reminders` | Set `enabled` to opt a tracked subscription into renewal email or a sandbox demo into renewal and failed-payment email. |
| `DELETE /api/subscriptions/:id` | Remove a canceled subscription owned by the signed-in account from the subscription list while retaining invoice and payment history. |
| `POST /api/subscriptions/:id/renewal-check-ins` | Record `dueOn` and `response` (`paid` or `unpaid`). A paid check-in requires `paidOn` in `YYYY-MM-DD` format on or after `dueOn`. For late payments, also send `billingInterval` as `month` or `year`. The server computes the next renewal. |
| `PATCH /api/subscriptions/:id/renewal-check-ins/:dueOn/amount` | Add a missing receipt amount with `amountInPaise` to an existing paid check-in. |
| `GET /api/invoices`, `GET /api/invoices/:id`, `GET /api/invoices/subscription/:id/history` | Account invoices and subscription billing history. |
| `POST /api/invoices/generate` | Submit `subscriptionId`, `billingPeriodStart`, `billingPeriodEnd`, and `dueDate`. Use ISO dates. |
| `GET /api/payments`, `POST /api/payments/:invoiceId/checkout` | List attempts or request a Stripe sandbox checkout URL. Checkout accepts optional boolean `saveCard`. |
| `POST /api/payments/:invoiceId/confirm-checkout` | Recheck the signed-in owner's existing Stripe Checkout and record a confirmed successful sandbox payment if needed. |
| `GET /api/dunning/status/:invoiceId` | Read the status, next attempt, and retry count. |
| `POST /api/webhooks/stripe` | Accepts signed Stripe sandbox events and uses Stripe authentication in place of an account JWT. |
| `GET /api/analytics`, `GET /api/analytics/subscriptions/:id/risk` | Account billing metrics and subscription risk. The risk endpoint accepts an optional `environment=live` or `environment=sandbox`. |
| `GET /api/analytics/report` | Signed-in account’s report. Accepts `period=month` or `period=year`, `year`, `month` from 1 to 12, and `environment=live` or `environment=sandbox`. Defaults to the current IST month and real activity. |
| `GET /api/analytics/report/invoices/:id/activity` | The signed-in owner’s Stripe payment and retry history for an invoice. Requires `environment=live` or `environment=sandbox`. |
| `GET /api/shared-splits/:id`, `PUT /api/shared-splits/:id` | Read the owned tracked subscription’s split and recent renewal cycles. Save `members`, `daysBefore`, `paymentNote`, and `reminders`. |
| `PATCH /api/shared-splits/:id/reminders`, `PATCH /api/shared-splits/:id/cycles/:date/payments` | Pause or enable reminder emails, or mark one member’s renewal share paid or unpaid. |
| `GET /api/admin/users`, `POST /api/admin/users` | List with optional `q`, `role`, and `page`, or create an ordinary account. |
| `GET /api/admin/users/:id`, `PATCH /api/admin/users/:id`, `DELETE /api/admin/users/:id` | Inspect, update, or delete. Deletion accepts `confirmEmail`. |
| `GET /api/admin/settings`, `PUT /api/admin/settings` | Read or set `retryDays` and the `templates` object. |

The optional development endpoints are `POST /api/payments/:invoiceId/attempt`, `POST /api/dunning/test/:invoiceId`, `POST /api/webhooks/mock`, and `GET /api/webhooks/events`. Mock webhook endpoints require the `x-webhook-secret` header.

## Testing

After running `npm run build` and `npm start`, open `/api/health` and confirm the database is connected. Use dedicated test records, an inbox you control, and Stripe test payment details.

| Flow | What to check |
| --- | --- |
| Account and access | Verify a registration code, then test sign-in and sign-out. Confirm a signed-out request is denied and a regular user cannot open Admin or access another account’s data. |
| Subscription tracking | Create a tracked subscription, record a renewal, and confirm its dates and spending update. Edit the price and check that prior payment history retains its amount. |
| Shared costs | Split a plan with test members, verify the total down to the paise, and mark a share as paid. Check that reminders include the billing period and go only to members still marked unpaid. |
| Stripe sandbox | Generate an invoice, confirm a repeated request cannot create a duplicate for the same billing period, and complete a sandbox payment. Use a decline test card and a saved test method to exercise retries and recovery. |
| AI Reports | Compare monthly and yearly totals and verify that tracked renewal check-ins appear in real activity while test payments appear in sandbox activity. When no verified outcomes are available, the risk estimate should be unavailable. |

See [TEAM_CONTRIBUTION.md](TEAM_CONTRIBUTION.md) for module responsibilities and [PROJECT_AUDIT.md](PROJECT_AUDIT.md) for the pre-implementation assessment and presentation scope.
