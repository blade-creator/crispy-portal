'use strict';

const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

const pool = new Pool({
  // Without DATABASE_URL (development): local database, password from PGPASSWORD
  connectionString: process.env.DATABASE_URL || 'postgresql://dashboard@localhost:5432/dashboard',
  ssl: process.env.PGSSLMODE === 'disable' ? false
     : process.env.PGSSLMODE ? { rejectUnauthorized: process.env.PGSSLMODE !== 'require' }
     : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'pg_pool_error', error: err.message }));
});

// Arbitrary constant shared by every node: only one runs the migrations at a time
const MIGRATION_LOCK = 4820115;

// Resolves once a writable database answers. Never gives up: in a cluster the
// database appears only when enough nodes have started.
async function waitForDatabase({ maxDelayMs = 30000, db = pool,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let delay = 1000;
  for (;;) {
    let reason;
    try {
      const { rows } = await db.query('SELECT pg_is_in_recovery() AS replica');
      if (!rows[0].replica) return;
      reason = 'database is read-only';
    } catch (err) {
      reason = err.message || err.code;
    }
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'waiting_for_database', reason, retry_in_ms: delay }));
    await sleep(delay);
    delay = Math.min(delay * 2, maxDelayMs);
  }
}

async function migrate() {
  // A dedicated connection holds the lock; PostgreSQL releases it if it drops
  const client = await pool.connect();
  let failure;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const { rows } = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (rows.length) continue;

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'migration_applied', file }));
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
  } catch (err) {
    failure = err;
    throw err;
  } finally {
    // On failure the connection is destroyed, which also releases the lock
    client.release(failure);
  }
}

async function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getSetting(key) {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows.length ? rows[0].value : null;
}

async function setSetting(key, value) {
  await pool.query(
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    [key, value]
  );
}

async function getSettings(keys) {
  const { rows } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [keys]);
  const result = Object.fromEntries(keys.map((k) => [k, null]));
  for (const { key, value } of rows) result[key] = value;
  return result;
}

module.exports = { pool, migrate, waitForDatabase, query, withTransaction, getSetting, setSetting, getSettings };
