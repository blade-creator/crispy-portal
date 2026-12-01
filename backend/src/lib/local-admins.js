'use strict';

// Local administrator accounts, shared by the web routes and src/cli-admin.js.

const { createHash, randomBytes } = require('node:crypto');
const { pool, withTransaction, getSettings, setSetting } = require('../db');
const { hashPassword, verifyPassword } = require('./password');
const { encrypt, decrypt } = require('./crypto');
const { matchTotp, base32Encode } = require('./totp');

const RECOVERY_CODE_COUNT = 10;
const POLICY_LIMITS = { maxAttempts: [3, 10], lockMinutes: [1, 1440] };

const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase();

// An error to show to the user; "code" lets the interface translate it
class UserError extends Error {
  constructor(message, status = 400, code = undefined) { super(message); this.status = status; this.code = code; }
}

// ── Anti brute force ─────────────────────────────────────────────────────────
async function getPolicy() {
  const s = await getSettings(['bruteforce_enabled', 'bruteforce_max_attempts', 'bruteforce_lock_minutes']);
  return {
    enabled: s.bruteforce_enabled !== '0',
    maxAttempts: Number(s.bruteforce_max_attempts) || 5,
    lockMinutes: Number(s.bruteforce_lock_minutes) || 15,
  };
}

async function setPolicy({ enabled, maxAttempts, lockMinutes }) {
  await setSetting('bruteforce_enabled', enabled ? '1' : '0');
  await setSetting('bruteforce_max_attempts', String(maxAttempts));
  await setSetting('bruteforce_lock_minutes', String(lockMinutes));
}

// Counts an attempt BEFORE it is checked, in one statement, so that parallel
// requests cannot try more codes than allowed. Returns false when the account
// is locked. The attempt reaching the maximum locks the account; a success
// then clears it (see refundAttempt / recordLogin). Old failures are forgotten
// after the lock duration.
async function reserveAttempt(id) {
  const policy = await getPolicy();
  if (!policy.enabled) return true;
  // $2 = maximum, $3 = lock duration in minutes
  const attempts = `CASE WHEN last_failed_at IS NULL OR last_failed_at < now() - make_interval(mins => $3::int)
                         THEN 1 ELSE failed_attempts + 1 END`;
  const { rowCount } = await pool.query(
    `UPDATE local_admins SET
       failed_attempts = ${attempts},
       locked_until    = CASE WHEN (${attempts}) >= $2::int THEN now() + make_interval(mins => $3::int) END,
       last_failed_at  = now()
     WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())`,
    [id, policy.maxAttempts, policy.lockMinutes]
  );
  return rowCount === 1;
}

// A correct password is not a failure. Earlier failures stay counted until the
// second factor succeeds: knowing the password gives no extra code attempts.
async function refundAttempt(id) {
  await pool.query(
    'UPDATE local_admins SET failed_attempts = GREATEST(failed_attempts - 1, 0), locked_until = NULL WHERE id = $1',
    [id]
  );
}

async function isLocked(id) {
  if (!(await getPolicy()).enabled) return false;
  const { rows } = await pool.query('SELECT locked_until > now() AS locked FROM local_admins WHERE id = $1', [id]);
  return !!rows[0]?.locked;
}

// ── Authentication ───────────────────────────────────────────────────────────
// Used when the email is unknown, so that the response takes as long
const dummyHash = hashPassword(randomBytes(24).toString('hex'));

// Returns the account if the password is right and the account not locked
async function checkPassword(email, password) {
  const { rows } = await pool.query('SELECT * FROM local_admins WHERE email = $1', [normalizeEmail(email)]);
  const admin = rows[0];
  if (!admin) {
    await verifyPassword(password, await dummyHash);
    return null;
  }
  if (!(await reserveAttempt(admin.id))) return null;
  if (!(await verifyPassword(password, admin.password_hash))) return null;
  await refundAttempt(admin.id);
  return admin;
}

async function getById(id) {
  const { rows } = await pool.query('SELECT * FROM local_admins WHERE id = $1', [id]);
  return rows[0] || null;
}

const hashRecoveryCode = (code) =>
  createHash('sha256').update(String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

function newRecoveryCode() {
  const raw = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

// Accepts the current TOTP code or an unused recovery code.
// Returns 'totp', 'recovery' or null.
async function checkSecondFactor(admin, code) {
  const step = matchTotp(decrypt(admin.totp_secret), code);
  if (step !== null) {
    const { rowCount } = await pool.query(
      'UPDATE local_admins SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)',
      [admin.id, step]
    );
    return rowCount ? 'totp' : null;
  }
  const { rowCount } = await pool.query(
    'UPDATE local_admin_recovery_codes SET used_at = now() WHERE admin_id = $1 AND code_hash = $2 AND used_at IS NULL',
    [admin.id, hashRecoveryCode(code)]
  );
  return rowCount ? 'recovery' : null;
}

async function recordLogin(id) {
  await pool.query(
    'UPDATE local_admins SET failed_attempts = 0, last_failed_at = NULL, locked_until = NULL, last_login_at = now() WHERE id = $1',
    [id]
  );
}

// Enrols the second factor; returns the recovery codes (shown only once)
async function enrolTotp(admin, secret, step, newPasswordHash) {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE local_admins SET totp_secret = $3, totp_last_step = $4,
         password_hash = COALESCE($5, password_hash), must_change_password = false
       WHERE id = $1 AND session_version = $2 AND totp_secret IS NULL`,
      [admin.id, admin.session_version, encrypt(secret), step, newPasswordHash]
    );
    if (!rowCount) throw new UserError('This account changed meanwhile: sign in again', 409);
    await db.query('DELETE FROM local_admin_recovery_codes WHERE admin_id = $1', [admin.id]);
    for (const code of codes) {
      await db.query('INSERT INTO local_admin_recovery_codes (admin_id, code_hash) VALUES ($1, $2)',
        [admin.id, hashRecoveryCode(code)]);
    }
  });
  return codes;
}

async function changeOwnPassword(admin, newPasswordHash) {
  const { rowCount } = await pool.query(
    'UPDATE local_admins SET password_hash = $3, must_change_password = false WHERE id = $1 AND session_version = $2',
    [admin.id, admin.session_version, newPasswordHash]
  );
  if (!rowCount) throw new UserError('This account changed meanwhile: sign in again', 409);
}

// ── Management ───────────────────────────────────────────────────────────────
async function list() {
  const { enabled } = await getPolicy();
  const { rows } = await pool.query(
    `SELECT a.id, a.email, a.name, a.must_change_password, a.totp_secret IS NOT NULL AS totp_enabled,
            COALESCE(a.locked_until > now(), false) AS locked, a.locked_until, a.last_login_at,
            (SELECT count(*)::int FROM local_admin_recovery_codes c
              WHERE c.admin_id = a.id AND c.used_at IS NULL) AS recovery_codes_left
       FROM local_admins a ORDER BY a.email`
  );
  return rows.map((r) => ({ ...r, locked: enabled && r.locked }));
}

async function count() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM local_admins');
  return rows[0].n;
}

// The password is temporary: the owner changes it at first sign-in
async function create({ email, name, password }) {
  const { rows } = await pool.query(
    `INSERT INTO local_admins (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email`,
    [normalizeEmail(email), name || '', await hashPassword(password)]
  );
  if (!rows.length) throw new UserError('An account with this email already exists', 409, 'account_exists');
  return rows[0];
}

async function remove(id) {
  return withTransaction(async (db) => {
    // Two admins deleting each other at the same time must not leave zero account
    await db.query('LOCK TABLE local_admins IN EXCLUSIVE MODE');
    const { rows } = await db.query('SELECT count(*)::int AS n FROM local_admins');
    const target = await db.query('SELECT email FROM local_admins WHERE id = $1', [id]);
    if (!target.rows.length) throw new UserError('Account not found', 404);
    if (rows[0].n <= 1) throw new UserError('The last local administrator cannot be deleted', 409, 'last_admin');
    await db.query('DELETE FROM local_admins WHERE id = $1', [id]);
    return target.rows[0];
  });
}

async function resetOtp(id) {
  return withTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE local_admins SET totp_secret = NULL, totp_last_step = NULL, session_version = session_version + 1,
         failed_attempts = 0, last_failed_at = NULL, locked_until = NULL
       WHERE id = $1 RETURNING email`, [id]
    );
    if (!rows.length) throw new UserError('Account not found', 404);
    await db.query('DELETE FROM local_admin_recovery_codes WHERE admin_id = $1', [id]);
    return rows[0];
  });
}

async function resetPassword(id, password) {
  const { rows } = await pool.query(
    `UPDATE local_admins SET password_hash = $2, must_change_password = true, session_version = session_version + 1,
       failed_attempts = 0, last_failed_at = NULL, locked_until = NULL
     WHERE id = $1 RETURNING email`, [id, await hashPassword(password)]
  );
  if (!rows.length) throw new UserError('Account not found', 404);
  return rows[0];
}

async function unlock(id) {
  const { rows } = await pool.query(
    'UPDATE local_admins SET failed_attempts = 0, last_failed_at = NULL, locked_until = NULL WHERE id = $1 RETURNING email', [id]
  );
  if (!rows.length) throw new UserError('Account not found', 404);
  return rows[0];
}

// First account, from .env — only while no local account exists
async function bootstrap(log = console.log) {
  const email = normalizeEmail(process.env.ADMIN_BOOTSTRAP_EMAIL);
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (await count()) return false;
  if (!email || !password) {
    log(JSON.stringify({ ts: new Date().toISOString(), event: 'local_admin_none',
      msg: 'No local administrator: set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD, then restart' }));
    return false;
  }
  const { rowCount } = await pool.query(
    `INSERT INTO local_admins (email, name, password_hash)
     SELECT $1, 'Administrator', $2 WHERE NOT EXISTS (SELECT 1 FROM local_admins)
     ON CONFLICT (email) DO NOTHING`,
    [email, await hashPassword(password)]
  );
  if (rowCount) log(JSON.stringify({ ts: new Date().toISOString(), event: 'local_admin_created', email }));
  return rowCount === 1;
}

module.exports = {
  UserError, POLICY_LIMITS, normalizeEmail, getPolicy, setPolicy, reserveAttempt, refundAttempt, isLocked,
  checkPassword, getById, checkSecondFactor, recordLogin, enrolTotp, changeOwnPassword,
  list, count, create, remove, resetOtp, resetPassword, unlock, bootstrap,
};
