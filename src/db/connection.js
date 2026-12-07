const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { DatabaseSync } = require('node:sqlite');
const { PLANS } = require('../config/pricing');

function translatePlaceholdersToSqlite(sql) {
  return sql.replace(/\$(\d+)/g, '?');
}

function normalizeRow(row) {
  if (!row) return null;
  const out = {};
  for (const [key, val] of Object.entries(row)) {
    out[key] = typeof val === 'bigint' ? Number(val) : val;
  }
  return out;
}

class BillingDatabase {
  constructor(databaseUrl) {
    this.databaseUrl = databaseUrl || process.env.DATABASE_URL || 'sqlite:./data/billing.db';
    this.isSqlite = this.databaseUrl.startsWith('sqlite:');
    this.pool = null;
    this.sqlite = null;

    if (this.isSqlite) {
      const target = this.databaseUrl.slice('sqlite:'.length);
      if (target !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
      }
      this.sqlite = new DatabaseSync(target);
      this.sqlite.exec('PRAGMA foreign_keys = ON;');
      if (target !== ':memory:') {
        this.sqlite.exec('PRAGMA journal_mode = WAL;');
      }
    } else {
      this.pool = new Pool({ connectionString: this.databaseUrl });
    }
  }

  async query(sql, params = []) {
    if (this.isSqlite) {
      const translated = translatePlaceholdersToSqlite(sql);
      const stmt = this.sqlite.prepare(translated);
      const trimmed = translated.trim().toUpperCase();
      if (trimmed.startsWith('SELECT') || trimmed.includes('RETURNING')) {
        const rows = stmt.all(...params).map(normalizeRow);
        return { rows, rowCount: rows.length };
      }
      const info = stmt.run(...params);
      return { rows: [], rowCount: Number(info.changes || 0) };
    }

    return this.pool.query(sql, params);
  }

  async queryOne(sql, params = []) {
    const res = await this.query(sql, params);
    return res.rows[0] || null;
  }

  async exec(sql) {
    if (this.isSqlite) {
      this.sqlite.exec(sql);
      return;
    }
    await this.pool.query(sql);
  }

  async withTransaction(fn) {
    if (this.isSqlite) {
      this.sqlite.exec('BEGIN IMMEDIATE;');
      try {
        const tx = {
          isSqlite: true,
          query: (sql, params = []) => this.query(sql, params),
          queryOne: (sql, params = []) => this.queryOne(sql, params),
        };
        const result = await fn(tx);
        this.sqlite.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          this.sqlite.exec('ROLLBACK;');
        } catch (_) {
          // ignore rollback error
        }
        throw err;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = {
        isSqlite: false,
        query: (sql, params = []) => client.query(sql, params),
        queryOne: async (sql, params = []) => {
          const res = await client.query(sql, params);
          return res.rows[0] || null;
        },
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async migrate(retries = 10, delayMs = 1500) {
    const migrationPath = path.join(__dirname, '..', '..', 'migrations', '001_init.sql');
    const sql = fs.readFileSync(migrationPath, 'utf8');

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await this.exec(sql);
        for (const plan of Object.values(PLANS)) {
          await this.query(
            `INSERT INTO plans (id, name, api_call_limit, ai_token_limit, monthly_price_paise)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (id) DO NOTHING`,
            [plan.id, plan.name, plan.apiCallLimit, plan.aiTokenLimit, plan.monthlyPricePaise]
          );
        }
        return;
      } catch (err) {
        if (this.isSqlite || attempt === retries) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  async close() {
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

module.exports = { BillingDatabase };
