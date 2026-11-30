'use strict';

// SAML cache shared by every node (PostgreSQL). node-saml keeps the IDs of the
// requests it sent and of the assertions it accepted; an in-memory cache would
// be lost between the login and the callback, which may reach another node.
const DEFAULT_TTL_MS = 3600_000;

class PgSamlCache {
  constructor(pool, ttlMs = DEFAULT_TTL_MS) {
    this.pool = pool;
    this.ttlMs = ttlMs;
  }

  // Saves the key if it is absent or expired, atomically. Returns the saved row or null.
  async _save(key, value, expiresAt) {
    await this.pool.query('DELETE FROM saml_cache WHERE expires_at <= now()');
    const { rows } = await this.pool.query(
      `INSERT INTO saml_cache (key, value, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at,
         created_at = now() WHERE saml_cache.expires_at <= now()
       RETURNING created_at`,
      [key, value, expiresAt]
    );
    return rows[0] || null;
  }

  async saveAsync(key, value) {
    const row = await this._save(key, value, new Date(Date.now() + this.ttlMs));
    return row ? { value, createdAt: row.created_at.getTime() } : null;
  }

  async saveIfAbsentAsync(key, value, expiresAtMs) {
    return (await this._save(key, value, new Date(expiresAtMs))) !== null;
  }

  async getAsync(key) {
    const { rows } = await this.pool.query(
      'SELECT value FROM saml_cache WHERE key = $1 AND expires_at > now()', [key]);
    return rows[0]?.value ?? null;
  }

  async consumeAsync(key) {
    const { rows } = await this.pool.query(
      'DELETE FROM saml_cache WHERE key = $1 RETURNING value, expires_at > now() AS valid', [key]);
    return rows[0]?.valid ? rows[0].value : null;
  }

  async removeAsync(key) {
    if (key == null) return null;
    const { rows } = await this.pool.query('DELETE FROM saml_cache WHERE key = $1 RETURNING key', [key]);
    return rows[0]?.key ?? null;
  }
}

module.exports = { PgSamlCache };
