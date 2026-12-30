'use strict';

// End of a certificate that nobody renews: one uploaded by hand, or obtained
// automatically before the automatic renewal was turned off. The administrators
// see a banner (GET /api/tls/expiry); the audit log and Syslog receive a
// reminder at each of REMIND_DAYS. The automatic certificate has its own
// reminders (lib/acme.js), and the self-signed one lasts ten years.

const { pool } = require('../db');
const { describe } = require('./certificates');
const { log } = require('./audit');
const https = require('./https');

const REMIND_DAYS = [30, 14, 7, 3, 1, 0];
const DAY = 86400_000;
const FIRST_CHECK_MS = 90_000;
const CHECK_INTERVAL_MS = 60 * 60_000;

// { daysLeft, validTo, due: thresholds reached }. A certificate made for a short
// time is not announced as soon as it is installed: only the thresholds within
// the last half of its life count.
function expiryOf(certPem, now = Date.now()) {
  const { validFrom, validTo } = describe(certPem);
  const life = (Date.parse(validTo) - Date.parse(validFrom)) / DAY;
  const daysLeft = Math.floor((Date.parse(validTo) - now) / DAY);
  return { daysLeft, validTo, due: REMIND_DAYS.filter((d) => daysLeft <= d && d <= life / 2) };
}

// The certificate in use when nothing renews it, otherwise null
async function unattended() {
  const stored = await https.storedCertificate();
  if (!stored || stored.source === 'self-signed') return null;
  if (stored.source === 'acme') {
    const { rows } = await pool.query('SELECT 1 FROM acme WHERE enabled');
    if (rows.length) return null;
  }
  return stored;
}

// For the banner: null while there is nothing to announce
async function notice() {
  const stored = await unattended();
  if (!stored) return null;
  const { daysLeft, validTo, due } = expiryOf(stored.cert);
  return due.length ? { daysLeft, validTo } : null;
}

// On every node: the condition on the former value lets only one of them write
async function check() {
  const stored = await unattended();
  if (!stored) return;
  const { daysLeft, validTo, due } = expiryOf(stored.cert);
  if (due.every((d) => stored.reminded.includes(d))) return;
  const { rowCount } = await pool.query(
    'UPDATE tls_certificate SET reminded = $1 WHERE reminded = $2 AND cert = $3',
    [JSON.stringify(due), JSON.stringify(stored.reminded), stored.cert]);
  if (!rowCount) return;
  void log('system', daysLeft < 0 ? 'tls.cert_expired' : 'tls.cert_reminder',
    { daysLeft, validTo, subject: describe(stored.cert).subject });
}

function start() {
  const run = () => check().catch((err) =>
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'tls_expiry_check_failed', error: err.message })));
  setTimeout(() => { void run(); setInterval(run, CHECK_INTERVAL_MS).unref(); }, FIRST_CHECK_MS).unref();
}

module.exports = { REMIND_DAYS, expiryOf, notice, check, start };
