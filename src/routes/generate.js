const express = require('express');
const { generateRequestSchema } = require('../validation/schemas');
const { extractTenantId } = require('../middleware/tenantAuth');

function createGenerateRouter({ meterService }) {
  const router = express.Router();

  router.post('/generate', extractTenantId, async (req, res, next) => {
    try {
      const rawKey = req.headers['idempotency-key'];
      const idempotencyKey = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (!idempotencyKey) {
        return res.status(400).json({
          error: 'Missing required Idempotency-Key header',
        });
      }

      const parsed = generateRequestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue.path && issue.path.length > 0 ? issue.path.join('.') : 'body';
        return res.status(400).json({
          error: `Invalid field "${field}": ${issue.message}`,
        });
      }

      const result = await meterService.recordBillableUsage({
        tenantId: req.tenantId,
        idempotencyKey,
        prompt: parsed.data.prompt,
        apiCalls: parsed.data.api_calls,
        inputTokens: parsed.data.input_tokens,
        cachedInputTokens: parsed.data.cached_input_tokens,
        outputTokens: parsed.data.output_tokens,
        reasoningTokens: parsed.data.reasoning_tokens,
      });

      return res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err.statusCode === 429 && err.extra?.retryAfterSeconds) {
        res.set('Retry-After', String(err.extra.retryAfterSeconds));
      }
      if (err.statusCode) {
        return res.status(err.statusCode).json({
          error: err.message,
          ...(err.extra?.quota ? { quota: err.extra.quota } : {}),
        });
      }
      return next(err);
    }
  });

  return router;
}

module.exports = { createGenerateRouter };
