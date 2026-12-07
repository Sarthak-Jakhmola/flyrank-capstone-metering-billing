# Verification Evidence — Usage Metering & Billing Engine

All Section 6 requirements are verified by the automated test suite (`npm test` via `node --test tests/billing.test.js`) running against the real Express HTTP server, SQL migrations, repositories, and Razorpay HMAC-SHA256 webhook verification.

## Full Test Suite Run Output

```tap
> flyrank-capstone-metering-billing@1.0.0 test
> node --test tests/billing.test.js

TAP version 13
# Subtest: Usage Metering & Billing Engine (India / Razorpay Test Mode)
    ok 1 - PROBE 1: idempotent metering prevents double-counting on retried requests
    ok 2 - PROBE 2: exact quota boundary (999 -> 1000 allowed, 1001 -> 429) and past_due -> 402
    ok 3 - PROBE 3 & PROBE 4: Razorpay checkout, forged webhook 400, signed upgrade Free -> Pro, and replay deduplication
    ok 4 - PROBE 5: pinned integer money math prices cached input cheaper and reasoning tokens at output rate
# [USAGE_ALERT] tenant=tenant_free reached >=80% quota (api=85%, tokens=0%)
    ok 5 - BACKGROUND WORKER & VALIDATION: processes rollup jobs, retries failures with alert, and rejects invalid input with 400
1..5
# tests 5
# pass 5
# fail 0
```

## Proof Mapping to Section 6 Requirements

### 1. Metering (Idempotency / No Double-Counting)
- **Proof:** `PROBE 1: idempotent metering prevents double-counting on retried requests` (`ok 1`).
- Sending `POST /generate` twice with `Idempotency-Key: req-retry-001` returns `201` (`idempotent_replay: false`) on the first request and `200` (`idempotent_replay: true`, identical `event_id` and `cost_micros`) on the second; `GET /usage` reports `api_calls.used = 1` and `ai_tokens.used = 400`.
- Enforced at the schema level by `UNIQUE (tenant_id, idempotency_key)` in `migrations/001_init.sql` and inside `db.withTransaction` in `src/services/meterService.js`.

### 2. Quotas (Boundary Honesty & `429` / `402`)
- **Proof:** `PROBE 2: exact quota boundary (999 -> 1000 allowed, 1001 -> 429) and past_due -> 402` (`ok 2`).
- `tenant_free` (`free` plan limit `1,000` calls/month): `999` + `1` (`1000 <= 1000`) returns `201`; request `1001` returns `429 Too Many Requests` with `Retry-After` header and JSON quota error; replaying an already-accepted key at `1000/1000` still returns `200`.
- `tenant_lapsed` (`status = 'past_due'`) returns `402 Payment Required`.

### 3. Cost Calculation (Integer Micro-INR & AI Token Rules)
- **Proof:** `PROBE 5: pinned integer money math prices cached input cheaper and reasoning tokens at output rate` (`ok 4`).
- Pinned rates in `src/config/pricing.js`:
  - `apiCall`: `500` micro-INR
  - `inputToken`: `25` micro-INR
  - `cachedInputToken`: `5` micro-INR (5x cheaper than fresh input)
  - `outputToken`: `100` micro-INR
  - `reasoningToken`: `100` micro-INR (output rate)
- Verified request (`1` API call + `1000` input + `1000` cached input + `500` output + `500` reasoning):
  `500 + 25,000 + 5,000 + (500 + 500) * 100 = 130,500` micro-INR (`"0.130500"` INR, `13` paise), matching `GET /usage`.

### 4. Payment Integration (India / Razorpay Test Mode)
- **Proof:** `PROBE 3 & PROBE 4: Razorpay checkout, forged webhook 400, signed upgrade Free -> Pro, and replay deduplication` (`ok 3`).
- `POST /billing/checkout` returns `201` with `provider: "razorpay"` and a test `subscription_id` + `checkout_url`.
- Forged `X-Razorpay-Signature` returns `400` and leaves `tenant_free` on `free`.
- Valid HMAC-SHA256 signed `subscription.activated` webhook returns `200` (`duplicate: false`) and flips `tenant_free` from `free` to `pro` (`50,000` calls / `5,000,000` tokens in `GET /usage`).
- Replaying the same `X-Razorpay-Event-Id` returns `200` (`duplicate: true`) via `webhook_events` deduplication without re-processing.

### 5. Data Model, Tenant Isolation & Background Worker
- **Proof:** `PROBE 5` verifies `tenant_free` remains at `0` usage while `tenant_pro` accrues usage (`ok 4`); `BACKGROUND WORKER & VALIDATION` verifies `usage_rollup_and_alert` job execution (`status: 'completed'`), quota alert logging (`>=80%`), retry backoff, and `[JOB_ALERT_FAILURE]` on exhausted attempts (`ok 5`).
