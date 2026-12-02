'use strict';

const dgram = require('node:dgram');
const net = require('node:net');
const { pool, getSetting } = require('../db');
const { resolveAllowed } = require('./net-guard');

async function log(user, action, detail = {}) {
  const userEmail = (typeof user === 'object' ? user?.email : user) || 'system';
  const userName = typeof user === 'object' ? (user?.name || null) : null;
  const userGroups = typeof user === 'object' && Array.isArray(user?.groups) && user.groups.length
    ? JSON.stringify(user.groups) : null;
  const detailJson = JSON.stringify(detail);

  try {
    await pool.query(
      'INSERT INTO audit_log (user_email, user_name, user_groups, action, detail) VALUES ($1, $2, $3, $4, $5)',
      [userEmail, userName, userGroups, action, detailJson]
    );
  } catch (_) {}

  const entry = {
    ts: new Date().toISOString(),
    user: userEmail,
    ...(userName ? { name: userName } : {}),
    ...(userGroups ? { groups: user.groups } : {}),
    action,
    detail,
  };
  process.stdout.write(JSON.stringify(entry) + '\n');

  getSetting('syslog_enabled').then((enabled) => {
    if (enabled === '1') sendSyslog(entry).catch(() => {});
  }).catch(() => {});
}

async function sendSyslog(entry) {
  const host = (await getSetting('syslog_host')) || '127.0.0.1';
  const port = Number.parseInt((await getSetting('syslog_port')) || '514', 10);
  const proto = (await getSetting('syslog_protocol')) || 'udp';
  const msg = `<134>1 ${entry.ts} dashboard - - - ${JSON.stringify(entry)}`;
  // Connect to the checked address, not the name (no second DNS answer)
  const address = await resolveAllowed(host);

  if (proto === 'tcp') {
    await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: address, port }, () => {
        sock.write(msg + '\n');
        sock.end();
        resolve();
      });
      sock.on('error', reject);
      sock.setTimeout(2000, () => { sock.destroy(); reject(new Error('timeout')); });
    });
  } else {
    await new Promise((resolve, reject) => {
      const sock = dgram.createSocket(net.isIPv6(address) ? 'udp6' : 'udp4');
      const buf = Buffer.from(msg);
      sock.send(buf, 0, buf.length, port, address, (err) => {
        sock.close();
        err ? reject(err) : resolve();
      });
    });
  }
}

async function getRecent(limit = 100) {
  const { rows } = await pool.query(
    'SELECT * FROM audit_log ORDER BY id DESC LIMIT $1',
    [limit]
  );
  return rows;
}

module.exports = { log, getRecent };
