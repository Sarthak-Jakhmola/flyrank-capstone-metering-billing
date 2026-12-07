# Build Log — Usage Metering & Billing Engine

## Approach & India Stack Decision
- **Payment Provider Choice (India):** Stripe India requires invite-only / entity onboarding, whereas **Razorpay** offers instant $0 Test Mode in India (`rzp_test_*`, Subscriptions API, and HMAC-SHA256 `X-Razorpay-Signature` webhooks). We implemented `src/services/razorpayService.js` supporting both real Razorpay Test Mode REST calls (when `rzp_test_*` keys are supplied in `.env`) and an offline test-mode checkout simulator when placeholder keys are present.
- **Database Choice:** Designed PostgreSQL (`postgres:16-alpine` in `compose.yaml`) as the primary production database, paired with Node 22's built-in `node:sqlite` (`BillingDatabase` adapter in `src/db/connection.js`) so `npm test` and local runs work deterministically with zero external services.

## Where AI Assisted vs. What Was Verified / Refined
1. **Transaction & Lock Ordering:** Initial metering ordering needed idempotency lookup *before* quota evaluation—otherwise retrying an already-succeeded request at `1000/1000` calls would wrongly return `429` instead of replaying the original `200` receipt. Moved `findUsageByIdempotencyKey` ahead of quota and payment status checks inside `db.withTransaction`.
2. **Webhook Raw-Body Verification:** Mounted `POST /webhooks/razorpay` with `express.raw({ type: 'application/json' })` *before* `express.json()` in `src/app.js` so `crypto.timingSafeEqual` verifies the exact raw request bytes against `X-Razorpay-Signature`.
3. **Integer Money Math:** Replaced any floating-point currency math with exact integer micro-INR (`1 INR = 1,000,000 micro-INR`), billing cached input tokens at 5 micro-INR/token vs 25 for fresh input, and reasoning tokens at the 100 micro-INR/token output rate.
4. **Placeholder Translation & Row Normalization:** Added `$1 -> ?` placeholder translation and `BigInt -> Number` normalization in `src/db/connection.js` so identical SQL queries and migrations (`migrations/001_init.sql`) run on both PostgreSQL and `node:sqlite`.
