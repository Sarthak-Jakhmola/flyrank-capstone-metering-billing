# One-Page Design Doc — Usage Metering & Billing Engine

## 1. Problem Statement
SaaS backends that expose metered APIs and AI token endpoints fail silently when network retries double-count usage, quota checks lag behind writes, floating-point arithmetic corrupts money totals, or unverified payment webhooks overwrite subscription state. This service provides a multi-tenant metering, quota enforcement, exact integer-money pricing, and India-compatible **Razorpay Test Mode** subscription sync engine.

## 2. India Stack Choice ($0, No Credit Card)
- **Payments:** **Razorpay Test Mode** (natively available in India with free `rzp_test_*` keys, Subscriptions/Checkout links, and HMAC-SHA256 `X-Razorpay-Signature` webhooks — avoiding Stripe India invite-only onboarding barriers).
- **Compute & DB:** Node.js 22 + Express, PostgreSQL 16 (via Docker Compose) with built-in `node:sqlite` support for zero-dependency local runs and deterministic tests.

## 3. Data Model (`migrations/001_init.sql`)
- `plans`: `id` (`free`, `pro`), `name`, `api_call_limit`, `ai_token_limit`, `monthly_price_paise`
- `tenants`: `id`, `name`, `email`, `plan_id`, `status` (`active`, `past_due`, `cancelled`), `created_at`
- `subscriptions`: `id`, `tenant_id`, `provider`, `provider_subscription_id`, `plan_id`, `status`, `current_period_start`, `current_period_end`, `updated_at`
- `usage_events`: `id`, `tenant_id`, `idempotency_key`, `usage_type`, `api_calls`, `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_tokens`, `cost_micros`, `response_payload`, `billing_month`, `created_at` — with `UNIQUE (tenant_id, idempotency_key)` and `idx_usage_tenant_month`
- `webhook_events`: `event_id` (PK), `provider`, `event_type`, `payload`, `processed_at`
- `background_jobs`: `id`, `job_type`, `tenant_id`, `payload`, `status`, `attempts`, `max_attempts`, `last_error`, `next_run_at`, `created_at`, `updated_at`

## 4. API Surface
- `POST /generate`: Billable endpoint requiring `X-Tenant-Id` and `Idempotency-Key`. Checks idempotency first, enforces subscription status (`402` if lapsed/past_due) and monthly quotas (`429` if limit exceeded), records atomic `usage_event` with integer micro-INR pricing, and enqueues async rollup/alert job.
- `GET /usage`: Returns `{ tenant_id, plan, status, billing_month, api_calls, ai_tokens, cost }` scoped to the tenant.
- `POST /billing/checkout`: Creates a Razorpay Test Mode subscription checkout session (`free` → `pro`).
- `POST /webhooks/razorpay`: Verifies HMAC-SHA256 `X-Razorpay-Signature` over raw body (`400` on invalid), deduplicates via `webhook_events`, and syncs tenant plan/status (`subscription.activated`, `subscription.charged`, `subscription.halted`, `subscription.cancelled`).
- `GET /health`: Health check reporting DB readiness.

## 5. Layered Architecture
`HTTP Routes (src/routes/)` → `Validation (src/validation/)` → `Business Services (src/services/)` → `Repositories (src/db/)` → `PostgreSQL / node:sqlite`

## 6. Explicit Non-Goal
Invoicing PDF generation, mid-cycle proration, and overage billing are explicitly out of scope for the core engine (listed as future stretch enhancements).
