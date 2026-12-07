const express = require('express');
const { checkoutRequestSchema } = require('../validation/schemas');
const { extractTenantId } = require('../middleware/tenantAuth');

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

  return router;
}

module.exports = { createBillingRouter };
