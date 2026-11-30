'use strict';

const rateLimit = require('express-rate-limit');
const { pool } = require('../db');

class PgRateLimitStore {
  // Every limiter shares the table: the prefix keeps their counters apart
  // (express-rate-limit also reads it to detect two limiters using one key space)
  constructor(pool, prefix) {
    this.pool = pool;
    this.prefix = prefix;
    this.windowMs = 60_000;
  }

  init(options) {
    this.windowMs = options.windowMs;
    // Table created in migration 001_init.sql — no-op here
    setInterval(
      () => this.pool.query('DELETE FROM rate_limit_hits WHERE reset_time < now()').catch(() => {}),
      this.windowMs * 2
    ).unref();
  }

  async increment(key) {
    const resetTime = new Date(Date.now() + this.windowMs);
    const { rows } = await this.pool.query(
      `INSERT INTO rate_limit_hits (key, hits, reset_time) VALUES ($1, 1, $2)
       ON CONFLICT (key) DO UPDATE SET
         hits       = CASE WHEN rate_limit_hits.reset_time <= now() THEN 1 ELSE rate_limit_hits.hits + 1 END,
         reset_time = CASE WHEN rate_limit_hits.reset_time <= now() THEN $2 ELSE rate_limit_hits.reset_time END
       RETURNING hits, reset_time`,
      [this.prefix + key, resetTime]
    );
    return { totalHits: rows[0].hits, resetTime: rows[0].reset_time };
  }

  async decrement(key) {
    await this.pool.query(
      'UPDATE rate_limit_hits SET hits = GREATEST(0, hits - 1) WHERE key = $1',
      [this.prefix + key]
    );
  }

  async resetKey(key) {
    await this.pool.query('DELETE FROM rate_limit_hits WHERE key = $1', [this.prefix + key]);
  }

  async resetAll() {
    await this.pool.query('DELETE FROM rate_limit_hits WHERE key LIKE $1', [`${this.prefix}%`]);
  }
}

// Limiter whose counters are shared by all nodes (prefix keeps them apart)
function limit(prefix, windowMs, max, message, extra = {}) {
  return rateLimit({
    windowMs, max, standardHeaders: true, legacyHeaders: false,
    store: new PgRateLimitStore(pool, prefix), message: { error: message }, ...extra,
  });
}

module.exports = { PgRateLimitStore, limit };
