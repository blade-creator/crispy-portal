'use strict';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');
const { setSetting, getSetting } = require('../db');
const { requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { certUpload } = require('../lib/upload');
const { reloadHttps } = require('../https');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const CERTS_DIR = path.join(DATA_DIR, 'certs');

const router = express.Router();

// GET /api/tls
router.get('/', requireAdmin, async (req, res) => {
  try {
    const mode = (await getSetting('tls_mode')) || 'proxy';
    const certPath = path.join(CERTS_DIR, 'cert.pem');
    let certExpiry = null;
    if (fs.existsSync(certPath)) {
      try {
        const { execSync } = require('node:child_process');
        const out = execSync(`openssl x509 -enddate -noout -in "${certPath}" 2>/dev/null`).toString();
        const match = out.match(/notAfter=(.+)/);
        if (match) certExpiry = new Date(match[1]).toISOString();
      } catch {}
    }
    res.json({ mode, certExpiry, hasCert: fs.existsSync(certPath) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/tls/mode
router.put('/mode', requireAdmin, async (req, res) => {
  const schema = z.object({ mode: z.enum(['proxy', 'native']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });
  try {
    await setSetting('tls_mode', parsed.data.mode);
    log(req.session.user, 'tls.mode_change', { mode: parsed.data.mode });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/tls/cert — upload cert.pem + key.pem (memoryStorage → write to data/certs/)
router.post('/cert', requireAdmin, certUpload.fields([
  { name: 'cert', maxCount: 1 },
  { name: 'key', maxCount: 1 },
]), async (req, res) => {
  const files = req.files;
  if (!files?.cert?.[0] || !files?.key?.[0]) return res.status(400).json({ error: 'cert and key are required' });

  try {
    fs.mkdirSync(CERTS_DIR, { recursive: true });
    const destCert = path.join(CERTS_DIR, 'cert.pem');
    const destKey  = path.join(CERTS_DIR, 'key.pem');
    fs.writeFileSync(destCert, files.cert[0].buffer, { mode: 0o600 });
    fs.writeFileSync(destKey, files.key[0].buffer, { mode: 0o600 });

    await setSetting('tls_cert_path', destCert);
    await setSetting('tls_key_path', destKey);
    await setSetting('tls_mode', 'native');
    log(req.session.user, 'tls.cert_upload');

    const mode = await getSetting('tls_mode');
    if (mode === 'native') {
      await reloadHttps();
      res.json({ ok: true, message: 'Certificate applied, HTTPS reloaded.' });
    } else {
      res.json({ ok: true, message: 'Certificate saved.' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
