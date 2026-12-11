const path = require('path');
const express = require('express');
const { createRepositories } = require('./db/repositories');
const { createMeterService } = require('./services/meterService');
const { createUsageService } = require('./services/usageService');
const { createRazorpayService } = require('./services/razorpayService');
const { createRollupWorker } = require('./services/rollupWorker');
const { createGenerateRouter } = require('./routes/generate');
const { createUsageRouter } = require('./routes/usage');
const { createBillingRouter } = require('./routes/billing');
const { createWebhooksRouter } = require('./routes/webhooks');

function createApp(db, options = {}) {
  const repos = createRepositories(db);
  const meterService = createMeterService({ db, repos });
  const usageService = createUsageService({ db, repos });
  const razorpayService = createRazorpayService({ db, repos });
  const worker = createRollupWorker({
    repos,
    logger: options.logger || console,
    handlers: options.jobHandlers || {},
  });

  const app = express();

  // Mount raw-body webhook handler BEFORE express.json() so HMAC-SHA256 verification sees exact bytes
  app.use(createWebhooksRouter({ razorpayService }));

  app.use(express.json());
  app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    return next(err);
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/api', (req, res) => {
    res.status(200).json({
      name: 'Usage Metering & Billing Engine',
      version: '1.0.0',
      payment_provider: process.env.PAYMENT_PROVIDER || 'razorpay',
      endpoints: [
        'GET /health',
        'POST /generate',
        'GET /usage',
        'POST /billing/checkout',
        'POST /webhooks/razorpay',
      ],
    });
  });

  app.get('/health', async (req, res) => {
    try {
      await db.query('SELECT 1 AS ok');
      return res.status(200).json({
        status: 'ok',
        database: db.isSqlite ? 'sqlite' : 'postgresql',
        payment_provider: process.env.PAYMENT_PROVIDER || 'razorpay',
      });
    } catch (err) {
      return res.status(503).json({ status: 'error', error: err.message });
    }
  });

  app.use(createGenerateRouter({ meterService }));
  app.use(createUsageRouter({ usageService }));
  app.use(createBillingRouter({ razorpayService }));

  app.use((err, req, res, next) => {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, repos, worker };
}

module.exports = { createApp };
