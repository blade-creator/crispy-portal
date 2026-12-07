'use strict';

// Retention of the audit log (from 1.14.0).
//
// The audit log is a table of the database: it is replicated on every node
// and copied into every backup. Without a limit it grows forever. Rows older
// than the chosen duration (setting audit_retention_days) are deleted every
// few hours; the deletion itself is recorded (action "audit.purge").
// For a longer archive, Syslog sends each event elsewhere as it happens.
//
// To offer another duration: add it to RETENTION_CHOICES, and its label to
// the locales (audit.retention.choice_<days>).

const { pool, getSetting } = require('../db');

const RETENTION_CHOICES = [90, 182, 365, 730, 1095, 1825, 0];   // days, 0 = unlimited
const DEFAULT_RETENTION = 365;
const LOCK = 4820117;                 // one node purges at a time (see MIGRATION_LOCK in db/index.js)
const BATCH = 5000;                   // rows per DELETE: short locks, even for a large first purge
const FIRST_RUN_MS = 60 * 60_000;     // one hour after start: time to choose another duration after an update
const EVERY_MS = 6 * 3600_000;        // then every 6 hours

function isRetention(value) {
  return Number.isInteger(value) && RETENTION_CHOICES.includes(value);
}

// The stored value, or the default when it is missing or unexpected
async function retentionDays() {
  const n = Number(await getSetting('audit_retention_days'));
  return isRetention(n) ? n : DEFAULT_RETENTION;
}

// Deletes the rows older than the retention. Returns the number deleted, or
// null when another node is already purging.
async function purge({ log } = {}) {
  const days = await retentionDays();
  if (days === 0) return 0;
  const client = await pool.connect();
  let locked = false;
  let deleted = 0;
  try {
    locked = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK])).rows[0].ok;
    if (!locked) return null;
    for (;;) {
      const { rowCount } = await client.query(
        `DELETE FROM audit_log WHERE id IN (
           SELECT id FROM audit_log WHERE ts < now() - make_interval(days => $1) ORDER BY id LIMIT $2)`,
        [days, BATCH]);
      deleted += rowCount;
      if (rowCount < BATCH) break;
    }
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    client.release();
  }
  if (deleted > 0 && log) await log('system', 'audit.purge', { deleted, days });
  return deleted;
}

function startPurge(log) {
  const run = () => purge({ log }).catch((err) =>
    console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'audit_purge_failed', error: err.message })));
  setTimeout(() => { void run(); setInterval(run, EVERY_MS).unref(); }, FIRST_RUN_MS).unref();
}

// What the log weighs, and what it will weigh with the chosen retention.
// Pure function (tested): the figures come from stats().
function project({ rows, bytes, last30, oldest, days, now = Date.now() }) {
  const ageDays = oldest ? Math.max(1, (now - new Date(oldest).getTime()) / 86_400_000) : 0;
  const window = Math.min(30, ageDays);                     // days really observed
  const perDay = window > 0 ? last30 / window : 0;
  const bytesPerRow = rows > 0 ? bytes / rows : 0;
  const horizon = days === 0 ? 365 : days;                  // unlimited: size per year
  return {
    // Kept unrounded: the Audit screen recomputes the estimate for the
    // duration being chosen, before it is saved
    perDayExact: perDay,
    bytesPerRow,
    perDay: Math.round(perDay),
    projectedRows: Math.round(perDay * horizon),
    projectedBytes: Math.round(perDay * horizon * bytesPerRow),
    horizonDays: horizon,
  };
}

async function stats() {
  const days = await retentionDays();
  const { rows: [r] } = await pool.query(`
    SELECT count(*)::bigint AS rows, min(ts) AS oldest,
           count(*) FILTER (WHERE ts > now() - interval '30 days')::bigint AS last30,
           pg_total_relation_size('audit_log') AS bytes,
           pg_database_size(current_database()) AS db_bytes
    FROM audit_log`);
  const base = {
    rows: Number(r.rows), bytes: Number(r.bytes), last30: Number(r.last30),
    oldest: r.oldest, days,
  };
  return { ...base, databaseBytes: Number(r.db_bytes), choices: RETENTION_CHOICES, ...project(base) };
}

module.exports = { RETENTION_CHOICES, DEFAULT_RETENTION, isRetention, retentionDays, purge, startPurge, project, stats };
