const express = require('express');

function createWebhooksRouter({ razorpayService }) {
  const router = express.Router();

  router.post(
    '/webhooks/razorpay',
    express.raw({ type: 'application/json' }),
    async (req, res, next) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

        const signature = req.headers['x-razorpay-signature'];
        const eventIdHeader = req.headers['x-razorpay-event-id'];

        const result = await razorpayService.processWebhook({
          rawBody,
          signature,
          eventIdHeader,
        });

        return res.status(result.statusCode).json(result.body);
      } catch (err) {
        if (err.statusCode) {
          return res.status(err.statusCode).json({ error: err.message });
        }
        return next(err);
      }
    }
  );

  return router;
}

module.exports = { createWebhooksRouter };
