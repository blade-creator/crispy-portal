'use strict';

// The certificate used by the HAProxy of this node, through the volume shared
// with it: the file (read when HAProxy starts) and the admin socket (change
// without restart).

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const DIR = process.env.TLS_DIR || '/certs';
const ACTIVE = path.join(DIR, 'portal.pem');       // bound by ha/haproxy.cfg
const DEFAULT = path.join(DIR, 'default.pem');     // this node's self-signed certificate
const SOCKET = path.join(DIR, 'admin.sock');

const available = () => fs.existsSync(DIR);

// HAProxy ends a command payload at the first empty line
const bundle = ({ cert, key }) => `${cert}\n${key}`.replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim() + '\n';

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// Readable by HAProxy through the shared group; replaced in one step
function write(file, content) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, content, { mode: 0o640 });
  fs.chmodSync(temporary, 0o640);
  fs.renameSync(temporary, file);
}

function command(text) {
  return new Promise((resolve, reject) => {
    let answer = '';
    const socket = net.createConnection(SOCKET, () => socket.write(`${text}\n`));
    socket.setTimeout(5000, () => socket.destroy(new Error('HAProxy does not answer')));
    socket.on('data', (chunk) => { answer += chunk; });
    socket.on('end', () => resolve(answer));
    socket.on('error', reject);
  });
}

// true: HAProxy now uses it. false: HAProxy not reachable (starting, stopped);
// it will read the file. Throws if HAProxy refuses the certificate.
async function push(pem) {
  try {
    const set = await command(`set ssl cert ${ACTIVE} <<\n${pem}`);
    if (!/Transaction (created|updated)/i.test(set)) throw Object.assign(new Error(set.trim()), { refused: true });
    const commit = await command(`commit ssl cert ${ACTIVE}`);
    if (!/Success!/.test(commit)) {
      await command(`abort ssl cert ${ACTIVE}`);
      throw Object.assign(new Error(commit.trim()), { refused: true });
    }
    return true;
  } catch (err) {
    if (err.refused) throw err;
    return false;
  }
}

module.exports = { ACTIVE, DEFAULT, available, bundle, read, write, push };
