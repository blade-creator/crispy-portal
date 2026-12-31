'use strict';

const express = require('express');
const { z } = require('zod');
const { pool, setSetting } = require('../db');
const { requireAdmin } = require('../auth/middleware');
const { encrypt } = require('../lib/crypto');
const { log } = require('../lib/audit');
const { serverError } = require('../lib/errors');
const { resolveAllowed, fetchPinned } = require('../lib/net-guard');
const { parseIdpMetadata, MetadataError, MAX_BYTES } = require('../lib/saml-metadata');
const { publicBaseUrl } = require('../lib/base-url');
const { idleMinutes, IDLE_MIN, MAX_MINUTES } = require('../lib/admin-session');
const { logoUpload, bgUpload, saveUpload } = require('../lib/upload');
const sharp = require('sharp');

const router = express.Router();

const SENSITIVE_KEYS = new Set(['oidc_client_secret']);

// autoOrient: phones store photos on their side, with a mark that the
// conversion drops
async function optimizeImage(buffer) {
  return sharp(buffer)
    .autoOrient()
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

// GET /api/settings
router.get('/', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT key, value FROM settings');
    const result = {};
    for (const { key, value } of rows) {
      result[key] = SENSITIVE_KEYS.has(key) ? (value ? '••••••••' : '') : value;
    }
    // The public address used for the SSO callbacks (null: SAML cannot work)
    result._appBaseUrl = publicBaseUrl();
    result._samlSigningWarning =
      result.saml_want_assertions_signed === '0'
        ? 'Warning: SAML assertions may be unsigned when the whole response is signed.'
        : null;
    res.json(result);
  } catch (err) {
    serverError(res, err);
  }
});

const SettingsSchema = z.record(z.string().min(1), z.union([z.string(), z.null()]));

// PUT /api/settings
router.put('/', requireAdmin, async (req, res) => {
  const body = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => !k.startsWith('_')));
  const parsed = SettingsSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });

  const idle = parsed.data.admin_idle_minutes;
  if (idle && String(idleMinutes(idle)) !== idle) {
    return res.status(400).json({
      error: `Administrators' session: between ${IDLE_MIN} and ${MAX_MINUTES} minutes`,
      code: 'admin_idle', values: `${IDLE_MIN} – ${MAX_MINUTES}`,
    });
  }
  try {
    for (const [key, value] of Object.entries(parsed.data)) {
      // HTTPS options, the audit retention and the accepted file types have
      // their own checks (routes/tls.js, routes/audit.js, routes/files.js)
      if (value === null || value === '••••••••' || key.startsWith('tls_')
        || key === 'audit_retention_days' || key === 'file_extensions') continue;
      const toStore = SENSITIVE_KEYS.has(key) && value ? encrypt(value) : value;
      await setSetting(key, toStore);
    }
    void log(req.session.user, 'settings.update', { keys: Object.keys(parsed.data) });
    res.json({ ok: true });
  } catch (err) {
    serverError(res, err);
  }
});

// GET /api/settings/public
router.get('/public', async (req, res) => {
  try {
    const keys = [
      'site_title', 'site_bg_type', 'site_bg_color', 'site_bg_image_path',
      'site_accent_color', 'site_logo_path', 'auth_mode',
      'site_structure_color', 'home_banner_hidden', 'home_banner_title', 'home_banner_text',
      'tile_logo_size',
      'login_btn_text', 'login_subtitle', 'login_image_path', 'login_image_text',
    ];
    const { rows } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [keys]);
    const result = Object.fromEntries(keys.map((k) => [k, null]));
    for (const { key, value } of rows) result[key] = value;
    res.json(result);
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/settings/saml-metadata — reads an identity provider's metadata, from
// its address (the "descriptor") or from the file's content. Nothing is saved:
// the interface fills the form, the administrator checks it then saves.
router.post('/saml-metadata', requireAdmin, async (req, res) => {
  const { url, xml } = req.body || {};
  try {
    let text = xml;
    if (!text) {
      let target;
      try { target = new URL(String(url || '').trim()); } catch { throw new MetadataError('Enter the address of the metadata'); }
      if (!['http:', 'https:'].includes(target.protocol)) throw new MetadataError('The address must start with http:// or https://');
      // Fetched from the checked address only (no DNS rebinding), at most MAX_BYTES
      const response = await fetchPinned(target.href, { maxBytes: MAX_BYTES, timeoutMs: 10000 });
      if (response.status < 200 || response.status > 299) throw new MetadataError(`The identity provider answered ${response.status}`);
      text = response.text;
    }
    res.json(parseIdpMetadata(text));
  } catch (err) {
    // Reading failures are the administrator's to fix: explain, do not log as a server error
    const message = err instanceof MetadataError ? err.message : `Could not read the metadata: ${err.message}`;
    res.status(err instanceof MetadataError ? 400 : 502).json({ error: message });
  }
});

// GET /api/settings/oidc-discover
router.get('/oidc-discover', requireAdmin, async (req, res) => {
  const issuer = String(req.query.issuer || '').trim();
  if (!issuer) return res.status(400).json({ error: 'Missing issuer parameter' });
  try {
    const { Issuer } = require('openid-client');
    await resolveAllowed(new URL(issuer).hostname.replace(/^\[|\]$/g, ''));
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
    void log(req.session.user, 'settings.logo_upload', { path: logoPath });
    res.json({ path: logoPath });
  } catch (err) {
    serverError(res, err);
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
    void log(req.session.user, 'settings.background_upload', { path: bgPath, originalSize: req.file.size });
    res.json({ path: bgPath });
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/settings/login-image — picture of the sign-in page. Always
// converted: what cannot be read as a picture is refused.
router.post('/login-image', requireAdmin, bgUpload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing file' });
  let buffer;
  try {
    buffer = await optimizeImage(req.file.buffer);
  } catch {
    return res.status(400).json({ error: 'This picture cannot be read', code: 'image_unreadable' });
  }
  try {
    const imagePath = await saveUpload(buffer, 'image/webp');
    await setSetting('login_image_path', imagePath);
    void log(req.session.user, 'settings.login_image_upload', { path: imagePath, originalSize: req.file.size });
    res.json({ path: imagePath });
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
