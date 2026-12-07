const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { BillingDatabase } = require('../src/db/connection');
const { createRepositories } = require('../src/db/repositories');
const { seedDemoData } = require('../src/db/seed');
const { createApp } = require('../src/app');
const { signRazorpayPayload } = require('../src/services/razorpayService');

const TEST_WEBHOOK_SECRET = 'whsec_test_india_secret';

async function startTestServer(options = {}) {
  process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
  const db = new BillingDatabase('sqlite::memory:');
  await db.migrate();
  const repos = createRepositories(db);
  await seedDemoData(db, repos);

  const { app, worker } = createApp(db, options);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return { db, repos, worker, server, baseUrl };
}

async function stopTestServer(ctx) {
  ctx.worker.stop();
  await new Promise((resolve) => ctx.server.close(resolve));
  await ctx.db.close();
}

describe('Usage Metering & Billing Engine (India / Razorpay Test Mode)', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await stopTestServer(ctx);
  });

  it('PROBE 1: idempotent metering prevents double-counting on retried requests', async () => {
    const payload = {
      prompt: 'Summarize Q3 revenue report',
      api_calls: 1,
      input_tokens: 100,
      cached_input_tokens: 50,
      output_tokens: 200,
      reasoning_tokens: 50,
    };

    const res1 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'req-retry-001',
      },
      body: JSON.stringify(payload),
    });
    const body1 = await res1.json();

    assert.equal(res1.status, 201);
    assert.equal(body1.idempotent_replay, false);

    // Retry with identical Idempotency-Key
    const res2 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'req-retry-001',
      },
      body: JSON.stringify(payload),
    });
    const body2 = await res2.json();

    assert.equal(res2.status, 200);
    assert.equal(body2.idempotent_replay, true);
    assert.equal(body2.event_id, body1.event_id);
    assert.equal(body2.cost.cost_micros, body1.cost.cost_micros);

    // Confirm GET /usage recorded exactly 1 event
    const usageRes = await fetch(`${ctx.baseUrl}/usage`, {
      headers: { 'X-Tenant-Id': 'tenant_free' },
    });
    const usage = await usageRes.json();
    assert.equal(usageRes.status, 200);
    assert.equal(usage.api_calls.used, 1);
    assert.equal(usage.ai_tokens.used, 400);
    assert.equal(usage.cost.cost_micros, body1.cost.cost_micros);
  });

  it('PROBE 2: exact quota boundary (999 -> 1000 allowed, 1001 -> 429) and past_due -> 402', async () => {
    // Drive tenant_free to 999/1000 API calls
    const res999 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'bulk-999',
      },
      body: JSON.stringify({ prompt: 'Warmup batch', api_calls: 999 }),
    });
    assert.equal(res999.status, 201);

    // Call #1000 (exact boundary) must succeed
    const res1000 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'boundary-1000',
      },
      body: JSON.stringify({ prompt: 'Boundary call', api_calls: 1 }),
    });
    assert.equal(res1000.status, 201);

    // Call #1001 must be rejected with 429 Too Many Requests + Retry-After
    const res1001 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'over-limit-1001',
      },
      body: JSON.stringify({ prompt: 'Over quota call', api_calls: 1 }),
    });
    const body1001 = await res1001.json();
    assert.equal(res1001.status, 429);
    assert.ok(res1001.headers.get('retry-after'));
    assert.match(body1001.error, /quota exceeded/i);

    // Replay of already-accepted boundary-1000 at 1000/1000 must still return original 200
    const replay1000 = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'boundary-1000',
      },
      body: JSON.stringify({ prompt: 'Boundary call', api_calls: 1 }),
    });
    assert.equal(replay1000.status, 200);

    // Lapsed / past_due tenant returns 402 Payment Required
    const lapsedRes = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_lapsed',
        'Idempotency-Key': 'lapsed-1',
      },
      body: JSON.stringify({ prompt: 'Lapsed call', api_calls: 1 }),
    });
    const lapsedBody = await lapsedRes.json();
    assert.equal(lapsedRes.status, 402);
    assert.match(lapsedBody.error, /payment required/i);
  });

  it('PROBE 3 & PROBE 4: Razorpay checkout, forged webhook 400, signed upgrade Free -> Pro, and replay deduplication', async () => {
    // Create Razorpay test checkout session
    const checkoutRes = await fetch(`${ctx.baseUrl}/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
      },
      body: JSON.stringify({ plan_id: 'pro' }),
    });
    const checkout = await checkoutRes.json();
    assert.equal(checkoutRes.status, 201);
    assert.equal(checkout.provider, 'razorpay');
    assert.equal(checkout.target_plan, 'pro');
    assert.ok(checkout.subscription_id);

    // Forged signature must fail with 400 and leave tenant on free
    const webhookPayload = JSON.stringify({
      id: 'evt_rzp_activate_001',
      event: 'subscription.activated',
      payload: {
        subscription: {
          entity: {
            id: checkout.subscription_id,
            status: 'active',
            notes: { tenant_id: 'tenant_free', plan_id: 'pro' },
          },
        },
      },
    });

    const forgedRes = await fetch(`${ctx.baseUrl}/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'forged_bad_signature',
      },
      body: webhookPayload,
    });
    assert.equal(forgedRes.status, 400);

    const stillFreeRes = await fetch(`${ctx.baseUrl}/usage`, {
      headers: { 'X-Tenant-Id': 'tenant_free' },
    });
    const stillFree = await stillFreeRes.json();
    assert.equal(stillFree.plan.id, 'free');

    // Valid HMAC-SHA256 signed webhook flips tenant Free -> Pro
    const validSig = signRazorpayPayload(Buffer.from(webhookPayload), TEST_WEBHOOK_SECRET);
    const validRes = await fetch(`${ctx.baseUrl}/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': validSig,
        'X-Razorpay-Event-Id': 'evt_rzp_activate_001',
      },
      body: webhookPayload,
    });
    const validBody = await validRes.json();
    assert.equal(validRes.status, 200);
    assert.equal(validBody.duplicate, false);

    // Replay of the exact same webhook event is deduplicated
    const replayRes = await fetch(`${ctx.baseUrl}/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': validSig,
        'X-Razorpay-Event-Id': 'evt_rzp_activate_001',
      },
      body: webhookPayload,
    });
    const replayBody = await replayRes.json();
    assert.equal(replayRes.status, 200);
    assert.equal(replayBody.duplicate, true);

    // Verify GET /usage shows Pro limits (50,000 API calls / 5,000,000 AI tokens)
    const proUsageRes = await fetch(`${ctx.baseUrl}/usage`, {
      headers: { 'X-Tenant-Id': 'tenant_free' },
    });
    const proUsage = await proUsageRes.json();
    assert.equal(proUsage.plan.id, 'pro');
    assert.equal(proUsage.api_calls.limit, 50000);
    assert.equal(proUsage.ai_tokens.limit, 5000000);
  });

  it('PROBE 5: pinned integer money math prices cached input cheaper and reasoning tokens at output rate', async () => {
    // Expected micro-INR calculation:
    // api_calls:           1 * 500 =     500
    // input_tokens:     1000 *  25 =  25,000
    // cached_input:     1000 *   5 =   5,000
    // output_tokens:     500 * 100 =  50,000
    // reasoning_tokens:  500 * 100 =  50,000
    // Total:                        130,500 micro-INR = "0.130500" INR (13 paise)
    const res = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_pro',
        'Idempotency-Key': 'math-check-1',
      },
      body: JSON.stringify({
        prompt: 'Compute reasoning response',
        api_calls: 1,
        input_tokens: 1000,
        cached_input_tokens: 1000,
        output_tokens: 500,
        reasoning_tokens: 500,
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.cost.cost_micros, 130500);
    assert.equal(body.cost.cost_inr, '0.130500');
    assert.equal(body.cost.cost_paise, 13);

    const usageRes = await fetch(`${ctx.baseUrl}/usage`, {
      headers: { 'X-Tenant-Id': 'tenant_pro' },
    });
    const usage = await usageRes.json();
    assert.equal(usage.cost.cost_micros, 130500);
    assert.equal(usage.cost.cost_inr, '0.130500');
    assert.equal(usage.ai_tokens.used, 3000);
    assert.equal(usage.ai_tokens.breakdown.cached_input_tokens, 1000);
    assert.equal(usage.ai_tokens.breakdown.reasoning_tokens, 500);

    // Tenant isolation: tenant_free must remain at 0 usage
    const freeUsageRes = await fetch(`${ctx.baseUrl}/usage`, {
      headers: { 'X-Tenant-Id': 'tenant_free' },
    });
    const freeUsage = await freeUsageRes.json();
    assert.equal(freeUsage.api_calls.used, 0);
    assert.equal(freeUsage.cost.cost_micros, 0);
  });

  it('BACKGROUND WORKER & VALIDATION: processes rollup jobs, retries failures with alert, and rejects invalid input with 400', async () => {
    // Validation at boundary: missing Idempotency-Key -> 400
    const noKey = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': 'tenant_free' },
      body: JSON.stringify({ prompt: 'Hello' }),
    });
    assert.equal(noKey.status, 400);

    // Negative tokens -> 400
    const badTokens = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'bad-tokens',
      },
      body: JSON.stringify({ prompt: 'Hello', input_tokens: -5 }),
    });
    assert.equal(badTokens.status, 400);

    // Valid call enqueues a background job processed by worker
    const okRes = await fetch(`${ctx.baseUrl}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tenant-Id': 'tenant_free',
        'Idempotency-Key': 'job-check-1',
      },
      body: JSON.stringify({ prompt: 'Trigger worker', api_calls: 850 }),
    });
    assert.equal(okRes.status, 201);

    const processed = await ctx.worker.processOnce(new Date(Date.now() + 1000));
    assert.equal(processed, 1);

    const jobs = await ctx.repos.getJobsByTenant('tenant_free');
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'completed');

    // Test retry + permanent failure alert on failing job handler
    const alerts = [];
    await stopTestServer(ctx);
    ctx = await startTestServer({
      logger: { log: () => {}, error: (msg) => alerts.push(msg) },
      jobHandlers: {
        async failing_job() {
          throw new Error('simulated downstream outage');
        },
      },
    });

    const now = new Date();
    await ctx.db.withTransaction(async (tx) => {
      await ctx.repos.enqueueJob(tx, {
        id: 'job_fail_test',
        jobType: 'failing_job',
        tenantId: 'tenant_free',
        payload: '{}',
        maxAttempts: 2,
        nextRunAt: now.toISOString(),
        createdAt: now.toISOString(),
      });
    });

    // Attempt 1 -> retrying
    await ctx.worker.processOnce(new Date(now.getTime() + 100));
    let [failJob] = await ctx.repos.getJobsByTenant('tenant_free');
    assert.equal(failJob.status, 'retrying');
    assert.equal(failJob.attempts, 1);

    // Attempt 2 (after backoff) -> failed + alert emitted
    await ctx.worker.processOnce(new Date(now.getTime() + 5000));
    [failJob] = await ctx.repos.getJobsByTenant('tenant_free');
    assert.equal(failJob.status, 'failed');
    assert.equal(failJob.attempts, 2);
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /JOB_ALERT_FAILURE/);
  });
});
