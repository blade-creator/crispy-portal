'use strict';

const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../db');
const { safeLink } = require('../lib/links');
const { requireAdmin } = require('../auth/middleware');
const { encrypt, decrypt } = require('../lib/crypto');
const { log } = require('../lib/audit');
const { isRetention, retentionDays } = require('../lib/audit-retention');
const { serverError } = require('../lib/errors');

const router = express.Router();

// Settings that describe this installation, not its configuration: the last
// backup and the last vulnerability scan (written by ops/backup.sh and
// ops/scan.sh). Never exported, and ignored in an import (exports made before
// 1.14.2 carry them), so that the System screen never shows another
// installation's backup or scan. To add one, list its key here.
const LOCAL_ONLY_SETTINGS = new Set([
  'last_backup_at', 'last_backup_node', 'last_backup_file',
  'last_scan_at', 'last_scan_result',
  // The API tokens are not exported: the switch stays with them
  'api_enabled',
]);

// GET /api/backup/export
router.get('/export', requireAdmin, async (req, res) => {
  try {
    const { rows: cats } = await pool.query(
      'SELECT id, name, sort_order, color FROM categories ORDER BY sort_order'
    );

    const { rows: apps } = await pool.query('SELECT * FROM apps ORDER BY sort_order');
    const { rows: visRows } = await pool.query('SELECT app_id, group_name FROM app_visibility');
    const groupsByApp = new Map();
    for (const { app_id, group_name } of visRows) {
      if (!groupsByApp.has(app_id)) groupsByApp.set(app_id, []);
      groupsByApp.get(app_id).push(group_name);
    }
    // File tiles: which file, not its content. Files can be large, and an import
    // is held whole in memory; ops/backup.sh is what saves them.
    const { rows: fileRows } = await pool.query('SELECT app_id, name, sha256 FROM app_files WHERE app_id IS NOT NULL');
    const fileByApp = new Map(fileRows.map(({ app_id, ...file }) => [app_id, file]));
    const appsWithGroups = apps.map((app) => ({
      ...app, groups: groupsByApp.get(app.id) || [], file: fileByApp.get(app.id) || null,
    }));

    // Uploads stored as base64 (logos, backgrounds) — restores /uploads/<id> references intact
    const { rows: uploadRows } = await pool.query(
      "SELECT id, mime, encode(bytes, 'base64') AS data FROM uploads"
    );

    const { rows: settingsRows } = await pool.query('SELECT key, value FROM settings');
    const settings = Object.fromEntries(settingsRows
      .filter(({ key }) => !LOCAL_ONLY_SETTINGS.has(key))
      .map(({ key, value }) => [key, value]));

    const payload = JSON.stringify({
      version: 2,
      exportedAt: new Date().toISOString(),
      categories: cats,
      apps: appsWithGroups,
      uploads: uploadRows,
      settings,
    });
    const encrypted = encrypt(payload);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="dashboard-backup-${Date.now()}.json.enc"`);
    void log(req.session.user, 'backup.export');
    res.send(encrypted);
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/backup/import
router.post('/import', requireAdmin, express.text({ type: '*/*', limit: '50mb' }), async (req, res) => {
  let payload;
  try {
    payload = JSON.parse(decrypt(req.body));
  } catch {
    return res.status(400).json({ error: 'Invalid backup file or wrong APP_SECRET_KEY' });
  }

  const schema = z.object({
    version: z.union([z.literal(1), z.literal(2)]),
    categories: z.array(z.object({
      // BIGINT is serialized as string by pg → coerce to number
      id: z.coerce.number(),
      name: z.string(),
      sort_order: z.coerce.number().optional(),
      color: z.string().optional(),
    })).optional().default([]),
    apps: z.array(z.object({
      name: z.string(), url: z.string(),
      // From 1.16.0: file tiles and end date
      kind: z.enum(['link', 'file']).optional().default('link'),
      expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
      file: z.object({ name: z.string(), sha256: z.string() }).nullable().optional(),
      description: z.string().optional(),
      logo_url: z.string().optional(), open_new_tab: z.coerce.number().optional(),
      sort_order: z.coerce.number().optional(),
      category_id: z.coerce.number().nullable().optional(),
      groups: z.array(z.string()).optional(),
    }).refine((app) => app.kind === 'file' || safeLink(app.url), 'This address type is not allowed')),
    uploads: z.array(z.object({
      id: z.string(),
      mime: z.string(),
      data: z.string(),
    })).optional().default([]),
    settings: z.record(z.string(), z.string()),
  });

  const parsed = schema.safeParse(payload);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });

  const { categories, apps, uploads, settings } = parsed.data;

  try {
    // The audit retention goes through the same check as its own route, and a
    // change is recorded like one (audit.retention): an imported file must not
    // shorten it silently. An unexpected value is ignored. Read inside the try:
    // a database error must end in the usual 500 answer.
    const importedRetention = 'audit_retention_days' in settings ? Number(settings.audit_retention_days) : null;
    const retentionBefore = await retentionDays();
    const newRetention = isRetention(importedRetention) && importedRetention !== retentionBefore ? importedRetention : null;

    // File tiles whose file is not in this portal: kept, but hidden from users
    // until an administrator uploads the file again
    const filesMissing = await withTransaction(async (client) => {
      let missing = 0;
      // 0 — The files are not in the export: set them aside, step 4 puts them
      // back on their tiles. Those no tile takes are deleted after a day
      // (lib/files.js), which leaves time to import the right export.
      await client.query('UPDATE app_files SET app_id = NULL, detached_at = now() WHERE app_id IS NOT NULL');

      // 1 — Clear tables in order (cascades handle app_visibility + user_favorites)
      await client.query('DELETE FROM uploads');
      await client.query('DELETE FROM apps');      // cascade → app_visibility, user_favorites
      await client.query('DELETE FROM categories');

      // 2 — Restore uploads (same IDs → settings refs to /uploads/<id> remain valid)
      for (const up of uploads) {
        const buf = Buffer.from(up.data, 'base64');
        await client.query(
          'INSERT INTO uploads (id, mime, bytes) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET mime=EXCLUDED.mime, bytes=EXCLUDED.bytes',
          [up.id, up.mime, buf]
        );
      }

      // 3 — Restore categories, build old_id → new_id mapping table
      const catIdMap = new Map(); // old numeric id → new id
      for (const cat of categories) {
        const { rows } = await client.query(
          'INSERT INTO categories (name, sort_order, color) VALUES ($1, $2, $3) RETURNING id',
          [cat.name, cat.sort_order ?? 0, cat.color ?? '#6366f1']
        );
        catIdMap.set(cat.id, rows[0].id);
      }

      // 4 — Restore apps (remap category_id via catIdMap)
      for (const app of apps) {
        const newCatId = app.category_id != null ? (catIdMap.get(Number(app.category_id)) ?? null) : null;
        const { rows } = await client.query(
          `INSERT INTO apps (name, url, description, logo_url, open_new_tab, sort_order, category_id, kind, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [
            app.name, app.kind === 'file' ? '' : app.url, app.description || '', app.logo_url || '',
            app.open_new_tab ?? 1, app.sort_order ?? 0, newCatId, app.kind, app.expires_at ?? null,
          ]
        );
        const appId = rows[0].id;
        if (app.kind === 'file') {
          // Same name and same content
          const { rowCount } = await client.query(
            `UPDATE app_files SET app_id = $1 WHERE id = (
               SELECT id FROM app_files WHERE app_id IS NULL AND name = $2 AND sha256 = $3 LIMIT 1)`,
            [appId, app.file?.name ?? '', app.file?.sha256 ?? '']
          );
          if (!rowCount) missing += 1;
        }
        for (const g of app.groups || []) {
          await client.query(
            'INSERT INTO app_visibility (app_id, group_name) VALUES ($1, $2)',
            [appId, g]
          );
        }
      }

      // 5 — Restore settings: only the keys present in the file. A key missing
      // from it (older export, option added since) keeps its current value; the
      // interface says so next to the import button.
      for (const [k, v] of Object.entries(settings)) {
        if (k.startsWith('tls_')) continue;   // HTTPS options belong to this installation
        if (k === 'audit_retention_days') continue;   // below, checked
        if (LOCAL_ONLY_SETTINGS.has(k)) continue;     // this installation's own state
        // file_extensions needs no check here: blocked types are removed when it is read
        await client.query(
          'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
          [k, v]
        );
      }
      if (newRetention !== null) {
        await client.query("UPDATE settings SET value = $1 WHERE key = 'audit_retention_days'", [String(newRetention)]);
      }
      return missing;
    });

    if (newRetention !== null) {
      void log(req.session.user, 'audit.retention', { days: newRetention, from: retentionBefore, source: 'backup.import' });
    }

    void log(req.session.user, 'backup.import', {
      appsCount: apps.length,
      categoriesCount: categories.length,
      uploadsCount: uploads.length,
      ...(filesMissing ? { filesMissing } : {}),
    });
    res.json({ ok: true, appsImported: apps.length, categoriesImported: categories.length, uploadsImported: uploads.length, filesMissing });
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
