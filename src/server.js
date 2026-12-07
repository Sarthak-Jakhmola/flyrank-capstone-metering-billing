require('dotenv').config();
const { BillingDatabase } = require('./db/connection');
const { createRepositories } = require('./db/repositories');
const { seedDemoData } = require('./db/seed');
const { createApp } = require('./app');

const PORT = process.env.PORT || 3000;

async function start() {
  const db = new BillingDatabase();
  await db.migrate();

  const repos = createRepositories(db);
  const existing = await db.queryOne('SELECT COUNT(*) AS count FROM tenants');
  if (Number(existing?.count || 0) === 0) {
    await seedDemoData(db, repos);
    console.log('Seeded initial demo tenants (tenant_free, tenant_pro, tenant_lapsed)');
  }

  const { app, worker } = createApp(db);
  worker.start(2000);

  const server = app.listen(PORT, () => {
    console.log(`Metering & Billing Engine running on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    worker.stop();
    server.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
