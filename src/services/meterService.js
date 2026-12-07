const crypto = require('crypto');
const { calculateCostMicros, computeTotalTokens, formatMoney } = require('./pricingService');

class AppError extends Error {
  constructor(statusCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

function getCurrentBillingMonth(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function secondsUntilNextMonth(date = new Date()) {
  const nextMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0));
  return Math.max(1, Math.ceil((nextMonth.getTime() - date.getTime()) / 1000));
}

function createMeterService({ db, repos }) {
  return {
    async recordBillableUsage({
      tenantId,
      idempotencyKey,
      prompt = 'Generate response',
      apiCalls = 1,
      inputTokens = 0,
      cachedInputTokens = 0,
      outputTokens = 0,
      reasoningTokens = 0,
      billingMonth = getCurrentBillingMonth(),
    }) {
      return db.withTransaction(async (tx) => {
        const tenant = await repos.getTenantWithPlan(tx, tenantId);
        if (!tenant) {
          throw new AppError(404, `Tenant "${tenantId}" not found`);
        }

        // 1. Check idempotency key BEFORE payment/quota checks so replays return original result
        const existing = await repos.findUsageByIdempotencyKey(tx, tenantId, idempotencyKey);
        if (existing) {
          const originalBody = JSON.parse(existing.response_payload);
          return {
            statusCode: 200,
            idempotentReplay: true,
            body: {
              ...originalBody,
              idempotent_replay: true,
            },
          };
        }

        // 2. Payment / subscription status gate (402 Payment Required)
        if (tenant.status === 'past_due' || tenant.status === 'unpaid' || tenant.status === 'halted') {
          throw new AppError(
            402,
            `Payment required: tenant "${tenantId}" subscription status is "${tenant.status}". Upgrade or settle payment to continue.`
          );
        }

        // 3. Enforce monthly quotas BEFORE inserting usage event
        const current = await repos.getMonthlyUsageSummary(tx, tenantId, billingMonth);
        const requestedTokens = computeTotalTokens({
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningTokens,
        });

        const nextApiCalls = current.api_calls + apiCalls;
        if (nextApiCalls > tenant.api_call_limit) {
          throw new AppError(
            429,
            `API call quota exceeded (${current.api_calls}/${tenant.api_call_limit} used on ${tenant.plan_name} plan). Upgrade to Pro for higher limits.`,
            {
              retryAfterSeconds: secondsUntilNextMonth(),
              quota: {
                metric: 'api_calls',
                used: current.api_calls,
                requested: apiCalls,
                limit: tenant.api_call_limit,
                plan: tenant.plan_id,
              },
            }
          );
        }

        const nextAiTokens = current.ai_tokens + requestedTokens;
        if (nextAiTokens > tenant.ai_token_limit) {
          throw new AppError(
            429,
            `AI token quota exceeded (${current.ai_tokens}/${tenant.ai_token_limit} used on ${tenant.plan_name} plan). Upgrade to Pro for higher limits.`,
            {
              retryAfterSeconds: secondsUntilNextMonth(),
              quota: {
                metric: 'ai_tokens',
                used: current.ai_tokens,
                requested: requestedTokens,
                limit: tenant.ai_token_limit,
                plan: tenant.plan_id,
              },
            }
          );
        }

        // 4. Calculate integer micro-INR cost
        const costMicros = calculateCostMicros({
          apiCalls,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningTokens,
        });

        const eventId = `evt_${crypto.randomUUID()}`;
        const nowIso = new Date().toISOString();

        const responsePayload = {
          event_id: eventId,
          tenant_id: tenantId,
          plan_id: tenant.plan_id,
          billing_month: billingMonth,
          idempotency_key: idempotencyKey,
          idempotent_replay: false,
          output: `Generated metered response for: ${prompt.slice(0, 80)}`,
          metered: {
            api_calls: apiCalls,
            input_tokens: inputTokens,
            cached_input_tokens: cachedInputTokens,
            output_tokens: outputTokens,
            reasoning_tokens: reasoningTokens,
            total_tokens: requestedTokens,
          },
          cost: formatMoney(costMicros),
          usage_after: {
            api_calls: { used: nextApiCalls, limit: tenant.api_call_limit },
            ai_tokens: { used: nextAiTokens, limit: tenant.ai_token_limit },
          },
        };

        await repos.insertUsageEvent(tx, {
          id: eventId,
          tenantId,
          idempotencyKey,
          usageType: requestedTokens > 0 ? 'generate_ai' : 'api_call',
          apiCalls,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningTokens,
          costMicros,
          responsePayload: JSON.stringify(responsePayload),
          billingMonth,
          createdAt: nowIso,
        });

        // 5. Enqueue background rollup / quota-alert check off the request path
        const pctApi = Math.floor((nextApiCalls * 100) / tenant.api_call_limit);
        const pctTokens = Math.floor((nextAiTokens * 100) / tenant.ai_token_limit);
        await repos.enqueueJob(tx, {
          id: `job_${crypto.randomUUID()}`,
          jobType: 'usage_rollup_and_alert',
          tenantId,
          payload: JSON.stringify({
            event_id: eventId,
            billing_month: billingMonth,
            api_pct: pctApi,
            token_pct: pctTokens,
          }),
          maxAttempts: 3,
          nextRunAt: nowIso,
          createdAt: nowIso,
        });

        return {
          statusCode: 201,
          idempotentReplay: false,
          body: responsePayload,
        };
      });
    },
  };
}

module.exports = { AppError, getCurrentBillingMonth, createMeterService };
