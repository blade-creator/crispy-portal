'use strict';

const express = require('express');
const { z } = require('zod');
const { pool, getSetting, setSetting } = require('../db');
const { requireAdmin } = require('../auth/middleware');
const { encrypt } = require('../lib/crypto');
const { log } = require('../lib/audit');
const { logoUpload, bgUpload } = require('../lib/upload');
const sharp = require('sharp');
const crypto = require('node:crypto');

const router = express.Router();

const SENSITIVE_KEYS = new Set(['oidc_client_secret']);

async function optimizeImage(buffer) {
  return sharp(buffer)
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

async function saveUpload(buffer, mime) {
  const id = crypto.randomBytes(16).toString('hex');
  await pool.query('INSERT INTO uploads (id, mime, bytes) VALUES ($1, $2, $3)', [id, mime, buffer]);
  return `/uploads/${id}`;
}

// GET /api/settings
router.get('/', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT key, value FROM settings');
    const result = {};
    for (const { key, value } of rows) {
      result[key] = SENSITIVE_KEYS.has(key) ? (value ? '••••••••' : '') : value;
    }
    result._samlSigningWarning =
      result.saml_want_assertions_signed === '0'
        ? 'Warning: SAML assertion signature verification is disabled.'
        : null;
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const SettingsSchema = z.record(z.string().min(1), z.union([z.string(), z.null()]));

// PUT /api/settings
router.put('/', requireAdmin, async (req, res) => {
  const body = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => !k.startsWith('_')));
  const parsed = SettingsSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });

  try {
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value === null || value === '••••••••') continue;
      const toStore = SENSITIVE_KEYS.has(key) && value ? encrypt(value) : value;
      await setSetting(key, toStore);
    }
    log(req.session.user, 'settings.update', { keys: Object.keys(parsed.data) });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/settings/public
router.get('/public', async (req, res) => {
  try {
    const keys = [
      'site_title', 'site_bg_type', 'site_bg_color', 'site_bg_image_path',
      'site_accent_color', 'site_logo_path', 'auth_mode',
      'tile_bg_color', 'tile_bg_opacity', 'tile_border_color', 'tile_border_opacity', 'tile_logo_size',
      'navbar_bg_color', 'navbar_bg_opacity',
      'login_card_bg_color', 'login_card_bg_opacity', 'login_card_border_color',
      'login_title_color', 'login_btn_color', 'login_btn_text', 'login_subtitle',
    ];
    const { rows } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [keys]);
    const result = Object.fromEntries(keys.map((k) => [k, null]));
    for (const { key, value } of rows) result[key] = value;
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/settings/oidc-discover
router.get('/oidc-discover', requireAdmin, async (req, res) => {
  const issuer = (req.query.issuer || '').trim();
  if (!issuer) return res.status(400).json({ error: 'Missing issuer parameter' });
  try {
    const { Issuer } = require('openid-client');
    const discovered = await Issuer.discover(issuer);
    const m = discovered.metadata;
    res.json({
      issuer: m.issuer,
      authorization_endpoint: m.authorization_endpoint,
      token_endpoint: m.token_endpoint,
      userinfo_endpoint: m.userinfo_endpoint,
      end_session_endpoint: m.end_session_endpoint || null,
      jwks_uri: m.jwks_uri,
      scopes_supported: m.scopes_supported || [],
      claims_supported: m.claims_supported || [],
      response_types_supported: m.response_types_supported || [],
    });
  } catch (err) {
    res.status(502).json({ error: `Discovery failed: ${err.message}` });
  }
});

// POST /api/settings/logo
router.post('/logo', requireAdmin, logoUpload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing file' });
  try {
    const logoPath = await saveUpload(req.file.buffer, req.file.mimetype);
    await setSetting('site_logo_path', logoPath);
    log(req.session.user, 'settings.logo_upload', { path: logoPath });
    res.json({ path: logoPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/settings/background
router.post('/background', requireAdmin, bgUpload.single('background'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing file' });
  try {
    let buffer = req.file.buffer;
    let mime = 'image/webp';
    try {
      buffer = await optimizeImage(buffer);
    } catch (_) {
      buffer = req.file.buffer;
      mime = req.file.mimetype;
    }
    const bgPath = await saveUpload(buffer, mime);
    await setSetting('site_bg_image_path', bgPath);
    await setSetting('site_bg_type', 'image');
    log(req.session.user, 'settings.background_upload', { path: bgPath, originalSize: req.file.size });
    res.json({ path: bgPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
