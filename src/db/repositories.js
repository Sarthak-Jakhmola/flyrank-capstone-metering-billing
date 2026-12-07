function createRepositories(db) {
  return {
    async getTenantWithPlan(tx, tenantId) {
      const lockClause = tx.isSqlite ? '' : ' FOR UPDATE OF t';
      return tx.queryOne(
        `SELECT t.id, t.name, t.email, t.plan_id, t.status, t.created_at,
                p.name AS plan_name, p.api_call_limit, p.ai_token_limit, p.monthly_price_paise
         FROM tenants t
         JOIN plans p ON p.id = t.plan_id
         WHERE t.id = $1${lockClause}`,
        [tenantId]
      );
    },

    async getTenantReadOnly(tenantId) {
      return db.queryOne(
        `SELECT t.id, t.name, t.email, t.plan_id, t.status, t.created_at,
                p.name AS plan_name, p.api_call_limit, p.ai_token_limit, p.monthly_price_paise
         FROM tenants t
         JOIN plans p ON p.id = t.plan_id
         WHERE t.id = $1`,
        [tenantId]
      );
    },

    async createTenant(tx, { id, name, email, planId = 'free', status = 'active', createdAt }) {
      await tx.query(
        `INSERT INTO tenants (id, name, email, plan_id, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [id, name, email, planId, status, createdAt]
      );
    },

    async findUsageByIdempotencyKey(tx, tenantId, idempotencyKey) {
      return tx.queryOne(
        `SELECT id, tenant_id, idempotency_key, cost_micros, response_payload, created_at
         FROM usage_events
         WHERE tenant_id = $1 AND idempotency_key = $2`,
        [tenantId, idempotencyKey]
      );
    },

    async getMonthlyUsageSummary(executor, tenantId, billingMonth) {
      const row = await executor.queryOne(
        `SELECT
           COALESCE(SUM(api_calls), 0) AS api_calls,
           COALESCE(SUM(input_tokens), 0) AS input_tokens,
           COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens,
           COALESCE(SUM(output_tokens), 0) AS output_tokens,
           COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
           COALESCE(SUM(cost_micros), 0) AS cost_micros
         FROM usage_events
         WHERE tenant_id = $1 AND billing_month = $2`,
        [tenantId, billingMonth]
      );

      const apiCalls = Number(row?.api_calls || 0);
      const inputTokens = Number(row?.input_tokens || 0);
      const cachedInputTokens = Number(row?.cached_input_tokens || 0);
      const outputTokens = Number(row?.output_tokens || 0);
      const reasoningTokens = Number(row?.reasoning_tokens || 0);
      const costMicros = Number(row?.cost_micros || 0);

      return {
        api_calls: apiCalls,
        ai_tokens: inputTokens + cachedInputTokens + outputTokens + reasoningTokens,
        input_tokens: inputTokens,
        cached_input_tokens: cachedInputTokens,
        output_tokens: outputTokens,
        reasoning_tokens: reasoningTokens,
        cost_micros: costMicros,
      };
    },

    async insertUsageEvent(tx, event) {
      await tx.query(
        `INSERT INTO usage_events (
           id, tenant_id, idempotency_key, usage_type, api_calls,
           input_tokens, cached_input_tokens, output_tokens, reasoning_tokens,
           cost_micros, response_payload, billing_month, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          event.id,
          event.tenantId,
          event.idempotencyKey,
          event.usageType,
          event.apiCalls,
          event.inputTokens,
          event.cachedInputTokens,
          event.outputTokens,
          event.reasoningTokens,
          event.costMicros,
          event.responsePayload,
          event.billingMonth,
          event.createdAt,
        ]
      );
    },

    async updateTenantPlanAndStatus(tx, tenantId, { planId, status }) {
      await tx.query(
        `UPDATE tenants SET plan_id = $1, status = $2 WHERE id = $3`,
        [planId, status, tenantId]
      );
    },

    async upsertSubscription(tx, sub) {
      await tx.query(
        `INSERT INTO subscriptions (
           id, tenant_id, provider, provider_subscription_id, plan_id,
           status, current_period_start, current_period_end, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (tenant_id) DO UPDATE SET
           provider = EXCLUDED.provider,
           provider_subscription_id = EXCLUDED.provider_subscription_id,
           plan_id = EXCLUDED.plan_id,
           status = EXCLUDED.status,
           current_period_start = EXCLUDED.current_period_start,
           current_period_end = EXCLUDED.current_period_end,
           updated_at = EXCLUDED.updated_at`,
        [
          sub.id,
          sub.tenantId,
          sub.provider,
          sub.providerSubscriptionId,
          sub.planId,
          sub.status,
          sub.currentPeriodStart,
          sub.currentPeriodEnd,
          sub.updatedAt,
        ]
      );
    },

    async getSubscriptionByTenant(tenantId) {
      return db.queryOne(
        `SELECT id, tenant_id, provider, provider_subscription_id, plan_id, status,
                current_period_start, current_period_end, updated_at
         FROM subscriptions
         WHERE tenant_id = $1`,
        [tenantId]
      );
    },

    async findWebhookEvent(tx, eventId) {
      return tx.queryOne(
        `SELECT event_id, provider, event_type, processed_at
         FROM webhook_events
         WHERE event_id = $1`,
        [eventId]
      );
    },

    async insertWebhookEvent(tx, { eventId, provider, eventType, payload, processedAt }) {
      await tx.query(
        `INSERT INTO webhook_events (event_id, provider, event_type, payload, processed_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [eventId, provider, eventType, payload, processedAt]
      );
    },

    async enqueueJob(tx, job) {
      await tx.query(
        `INSERT INTO background_jobs (
           id, job_type, tenant_id, payload, status, attempts,
           max_attempts, last_error, next_run_at, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          job.id,
          job.jobType,
          job.tenantId,
          job.payload,
          'pending',
          0,
          job.maxAttempts || 3,
          null,
          job.nextRunAt,
          job.createdAt,
          job.createdAt,
        ]
      );
    },

    async getDueJobs(nowIso, limit = 20) {
      const res = await db.query(
        `SELECT id, job_type, tenant_id, payload, status, attempts, max_attempts, last_error, next_run_at
         FROM background_jobs
         WHERE status IN ('pending', 'retrying') AND next_run_at <= $1
         ORDER BY created_at ASC
         LIMIT $2`,
        [nowIso, limit]
      );
      return res.rows;
    },

    async markJobDone(id, updatedAt) {
      await db.query(
        `UPDATE background_jobs SET status = 'completed', updated_at = $1 WHERE id = $2`,
        [updatedAt, id]
      );
    },

    async markJobRetryOrFailed(id, { status, attempts, lastError, nextRunAt, updatedAt }) {
      await db.query(
        `UPDATE background_jobs
         SET status = $1, attempts = $2, last_error = $3, next_run_at = $4, updated_at = $5
         WHERE id = $6`,
        [status, attempts, lastError, nextRunAt, updatedAt, id]
      );
    },

    async getJobsByTenant(tenantId) {
      const res = await db.query(
        `SELECT id, job_type, tenant_id, payload, status, attempts, max_attempts, last_error, updated_at
         FROM background_jobs
         WHERE tenant_id = $1
         ORDER BY created_at ASC`,
        [tenantId]
      );
      return res.rows;
    },
  };
}

module.exports = { createRepositories };
