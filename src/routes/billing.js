const express = require('express');
const { checkoutRequestSchema } = require('../validation/schemas');
const { extractTenantId } = require('../middleware/tenantAuth');
const { signRazorpayPayload } = require('../services/razorpayService');

function createBillingRouter({ razorpayService }) {
  const router = express.Router();

  router.post('/billing/checkout', extractTenantId, async (req, res, next) => {
    try {
      const parsed = checkoutRequestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return res.status(400).json({
          error: `Invalid field "${issue.path.join('.') || 'body'}": ${issue.message}`,
        });
      }

      const session = await razorpayService.createCheckoutSession({
        tenantId: req.tenantId,
        planId: parsed.data.plan_id,
      });

      return res.status(201).json(session);
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return next(err);
    }
  });

  // Server-side test-mode webhook trigger for local evaluator UI demos (disabled when live rzp_test_* keys are active)
  router.post('/billing/demo-webhook', extractTenantId, async (req, res, next) => {
    try {
      if (razorpayService.isLiveTestKeysConfigured()) {
        return res.status(403).json({
          error: 'Demo webhook helper is disabled when real Razorpay keys are configured.',
        });
      }

      const event = req.body?.event || 'subscription.activated';
      const eventId = req.body?.event_id || `evt_demo_${Date.now()}`;
      const subscriptionId = req.body?.subscription_id || 'sub_test_demo';
      const targetPlan = event === 'subscription.cancelled' ? 'free' : 'pro';

      const payloadObj = {
        id: eventId,
        event,
        payload: {
          subscription: {
            entity: {
              id: subscriptionId,
              status: event === 'subscription.cancelled' ? 'cancelled' : 'active',
              notes: {
                tenant_id: req.tenantId,
                plan_id: targetPlan,
              },
            },
          },
        },
      };

      const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
      const signature = signRazorpayPayload(rawBody, process.env.RAZORPAY_WEBHOOK_SECRET);

      const result = await razorpayService.processWebhook({
        rawBody,
        signature,
        eventIdHeader: eventId,
      });

      return res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return next(err);
    }
  });

  return router;
}

module.exports = { createBillingRouter };
