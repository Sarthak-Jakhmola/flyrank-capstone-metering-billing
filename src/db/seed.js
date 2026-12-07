require('dotenv').config();
const { BillingDatabase } = require('./connection');
const { createRepositories } = require('./repositories');

async function seedDemoData(db, repos) {
  const nowIso = new Date().toISOString();
  await db.withTransaction(async (tx) => {
    await repos.createTenant(tx, {
      id: 'tenant_free',
      name: 'Acme India Startup',
      email: 'billing@acme.in',
      planId: 'free',
      status: 'active',
      createdAt: nowIso,
    });
    await repos.createTenant(tx, {
      id: 'tenant_pro',
      name: 'Bharat Scale Labs',
      email: 'ops@bharatscale.in',
      planId: 'pro',
      status: 'active',
      createdAt: nowIso,
    });
    await repos.createTenant(tx, {
      id: 'tenant_lapsed',
      name: 'Overdue Corp',
      email: 'accounts@overdue.in',
      planId: 'free',
      status: 'past_due',
      createdAt: nowIso,
    });
  });
}

if (require.main === module) {
  (async () => {
    const db = new BillingDatabase();
    const repos = createRepositories(db);
    await db.migrate();
    await seedDemoData(db, repos);
    console.log('Seeded demo tenants: tenant_free, tenant_pro, tenant_lapsed');
    await db.close();
  })().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}

module.exports = { seedDemoData };
