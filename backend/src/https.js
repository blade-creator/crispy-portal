'use strict';

const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { getSetting } = require('./db');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');

let httpsServer = null;

async function startHttps(app, port) {
  const certPath = path.join(DATA_DIR, 'certs', 'cert.pem');
  const keyPath = path.join(DATA_DIR, 'certs', 'key.pem');

  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    throw new Error('TLS certificate not found in data/certs/');
  }

  const opts = {
    cert: fs.readFileSync(certPath),
    key: fs.readFileSync(keyPath),
  };

  if (httpsServer) await closeServer();

  httpsServer = https.createServer(opts, app);
  await new Promise((resolve, reject) => {
    httpsServer.listen(port, (err) => (err ? reject(err) : resolve()));
  });

  return httpsServer;
}

async function reloadHttps() {
  if (!httpsServer) return;
  const { app: expressApp, port } = httpsServer.__meta || {};
  if (!expressApp || !port) return;
  await startHttps(expressApp, port);
}

async function closeServer() {
  if (!httpsServer) return;
  await new Promise((resolve) => httpsServer.close(resolve));
  httpsServer = null;
}

module.exports = { startHttps, reloadHttps, closeServer };
