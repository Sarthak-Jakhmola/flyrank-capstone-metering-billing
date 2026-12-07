# Usage Metering & Billing Engine (India / Razorpay Test Mode)

A multi-tenant SaaS metering, quota enforcement, integer money math, and subscription billing service built with **Node.js**, **Express**, **PostgreSQL / SQLite**, and **Razorpay Test Mode** ($0, no credit card required — designed for payment services available in India).

## Architecture

```
Client ──POST /generate (X-Tenant-Id, Idempotency-Key)──▶ Validation (Zod)
                                                               │
                                                               ▼
                       MeterService.recordBillableUsage() [Transaction]
                         ├─ Duplicate key? ──▶ Return cached 200 receipt
                         ├─ Status past_due? ▶ 402 Payment Required
                         ├─ Over monthly cap?▶ 429 Too Many Requests (+ Retry-After)
                         └─ Allowed ─────────▶ Insert usage_event (micro-INR)
                                                   └─ Enqueue background_job

Client ──GET /usage──────────────────────▶ UsageService ──▶ Rollup { used, limit, cost }

Client ──POST /billing/checkout──────────▶ RazorpayService (Test Mode Subscription)
Razorpay ─POST /webhooks/razorpay────────▶ HMAC-SHA256 verify (forged → 400)
                                               └─ Deduplicate (webhook_events)
                                               └─ Sync tenant plan & status (Free ↔ Pro)

RollupWorker (background) ───────────────▶ Process usage_rollup_and_alert + retries
```

## Plans, Quotas & Pinned Pricing (`src/config/pricing.js`)

| Plan | Monthly API Calls | Monthly AI Tokens | Monthly Price |
| :--- | :--- | :--- | :--- |
| `free` | `1,000` | `100,000` | `₹0` (`0` paise) |
| `pro` | `50,000` | `5,000,000` | `₹1,999` (`199,900` paise) |

All money is stored and summed as **integer micro-INR** (`1 INR = 1,000,000 micro-INR`; `1 paise = 10,000 micro-INR`) — floats are never used:
- **API Call:** `500` micro-INR / call (`₹0.50` per 1,000 calls)
- **Fresh Input Tokens:** `25` micro-INR / token (`₹25.00` per 1M tokens)
- **Cached Input Tokens:** `5` micro-INR / token (`₹5.00` per 1M tokens — 5x cheaper)
- **Output Tokens:** `100` micro-INR / token (`₹100.00` per 1M tokens)
- **Reasoning Tokens:** `100` micro-INR / token (billed at the output token rate)

## Setup & Run

### Option 1: Local Run (Zero External Dependencies via `node:sqlite`)

Requires Node.js 22+:

```bash
cp .env.example .env
# Optional: set DATABASE_URL=sqlite:./data/billing.db for zero-setup local SQLite
npm install
npm run seed
npm start
```

### Option 2: Full Stack with PostgreSQL (`docker compose up`)

```bash
cp .env.example .env
docker compose up
```

On startup, `src/server.js` applies [migrations/001_init.sql](./migrations/001_init.sql) and seeds 3 demo tenants (`tenant_free`, `tenant_pro`, `tenant_lapsed`) if `tenants` is empty.

### Run Automated Acceptance Tests

```bash
npm test
```

## Endpoints

| Method | Path | Headers / Query | Description | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | — | Readiness check (`database`, `payment_provider`) | `200`, `503` |
| `POST` | `/generate` | `X-Tenant-Id`, `Idempotency-Key` | Idempotent metered endpoint with quota & cost calculation | `201`, `200` (replay), `400`, `402`, `429` |
| `GET` | `/usage` | `X-Tenant-Id` (or `?tenant_id=`), optional `?month=YYYY-MM` | Monthly usage & micro-INR cost rollup | `200`, `400`, `404` |
| `POST` | `/billing/checkout` | `X-Tenant-Id` | Creates Razorpay Test Mode subscription checkout | `201`, `400`, `404`, `502` |
| `POST` | `/webhooks/razorpay` | `X-Razorpay-Signature`, optional `X-Razorpay-Event-Id` | Verifies HMAC-SHA256 signature, deduplicates events, syncs plan | `200`, `400` |

## Limitations & Scope Notes

- Uses **Razorpay Test Mode** (natively available in India with $0 test keys) instead of Stripe, as Stripe onboarding in India is restricted.
- When placeholder keys (`rzp_test_placeholder`) are left in `.env`, `/billing/checkout` returns a local test-mode simulated subscription payload so offline evaluation works without network credentials; supplying real `rzp_test_*` credentials calls Razorpay's `/v1/subscriptions` endpoint directly.
- Overage billing, monthly PDF invoices, and mid-cycle proration are intentionally omitted per core capstone scope.
