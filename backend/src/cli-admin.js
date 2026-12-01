'use strict';

// Server-side recovery of local administrator accounts (see ops/admin.sh).
// Usage: node src/cli-admin.js list | unlock EMAIL | reset-otp EMAIL | reset-password EMAIL
//        | https-redirect off

const { randomBytes } = require('node:crypto');
const { pool } = require('./db');
const admins = require('./lib/local-admins');
const { log } = require('./lib/audit');
const https = require('./lib/https');

const USAGE = 'Usage: ops/admin.sh list | unlock EMAIL | reset-otp EMAIL | reset-password EMAIL | https-redirect off';

async function main([command, email]) {
  if (command === 'list') {
    for (const a of await admins.list()) {
      console.log(`${a.email}  otp=${a.totp_enabled ? 'yes' : 'no'}  recovery-codes=${a.recovery_codes_left}`
        + `${a.locked ? '  LOCKED' : ''}${a.must_change_password ? '  temporary-password' : ''}`);
    }
    return 0;
  }
  if (command === 'https-redirect' && email === 'off') {
    await https.disableRedirect();
    console.log('HTTPS redirect and HSTS disabled (effective within 5 seconds).');
    await log('server-cli', 'tls.options', { redirect: false, hsts: false });
    return 0;
  }
  const actions = { unlock: 'admin.local.unlock', 'reset-otp': 'admin.local.reset_otp', 'reset-password': 'admin.local.reset_password' };
  if (!actions[command] || !email) { console.error(USAGE); return 2; }

  const account = (await admins.list()).find((a) => a.email === admins.normalizeEmail(email));
  if (!account) { console.error(`No local administrator "${email}" (see: ops/admin.sh list)`); return 1; }

  if (command === 'unlock') {
    await admins.unlock(account.id);
    console.log(`${account.email} unlocked.`);
  } else if (command === 'reset-otp') {
    await admins.resetOtp(account.id);
    console.log(`OTP of ${account.email} removed: it will be set up again at the next sign-in.`);
  } else {
    // Generated here rather than typed: nothing ends up in the shell history
    const temporary = randomBytes(15).toString('base64url');
    await admins.resetPassword(account.id, temporary);
    console.log(`Temporary password of ${account.email}: ${temporary}`);
    console.log('It must be changed at the next sign-in.');
  }
  await log('server-cli', actions[command], { account: account.email });
  return 0;
}

main(process.argv.slice(2))
  .then((code) => { process.exitCode = code; })
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => pool.end().catch(() => {}), 500));
