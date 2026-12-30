'use strict';

const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../db');
const { requireAuth, requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError, UserError } = require('../lib/errors');
const { logoUpload, saveUpload } = require('../lib/upload');
const { safeLink } = require('../lib/links');
const { AVAILABLE, canSee, visibleApp } = require('../lib/visibility');
const files = require('../lib/files');
const multer = require('multer');
const { limit } = require('../lib/rate-limit-pg-store');

const router = express.Router();

const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 } });

const linkUrl = z.string().url().refine(safeLink, 'This address type is not allowed');

// kind 'link': opens url. kind 'file': gives a file to download, url is empty.
// file_id: a file just uploaded (POST /api/files) to put on the tile.
// expires_at: users no longer see the tile after it; left out: unchanged.
const AppSchema = z.object({
  name: z.string().min(1).max(100),
  kind: z.enum(['link', 'file']).optional().default('link'),
  url: z.string().optional().default(''),
  file_id: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  expires_at: z.preprocess((v) => (v === '' || v === 'null' ? null : v),
    z.iso.datetime({ offset: true }).nullable().optional()),
  description: z.string().max(300).optional().default(''),
  logo_url: z.string().max(500).optional().default(''),
  open_new_tab: z.coerce.number().int().min(0).max(1).optional().default(1),
  sort_order: z.coerce.number().int().optional().default(0),
  // The form sends an empty value for "no category": it must not become 0 (no such category)
  category_id: z.preprocess((v) => (v === '' || v === 'null' || v === undefined ? null : v),
    z.coerce.number().int().positive().nullable()).default(null),
  groups: z.array(z.string()).optional().default([]),
}).superRefine((app, ctx) => {
  if (app.kind !== 'link') return;
  const url = linkUrl.safeParse(app.url);
  if (!url.success) ctx.addIssue({ code: 'custom', path: ['url'], message: url.error.issues[0].message });
}).transform((app) => (app.kind === 'file' ? { ...app, url: '' } : app));

// GET /api/apps — filtered by user groups (server-side)
router.get('/', requireAuth, async (req, res) => {
  try {
    const user = req.session.user;
    const { rows } = await pool.query(
      `SELECT a.*, f.name AS file_name, f.size::float8 AS file_size, f.has_password, ${AVAILABLE} AS available,
              a.expires_at IS NOT NULL AND a.expires_at <= now() AS expired
       FROM apps a LEFT JOIN app_files f ON f.app_id = a.id ORDER BY a.sort_order ASC, a.id ASC`);
    // has_password (a password saved in the file): only administrators are told
    const apps = rows.map(({ file_name, file_size, has_password, ...app }) => ({
      ...app,
      file: file_name === null ? null
        : { name: file_name, size: file_size, ...(user.isAdmin ? { has_password } : {}) },
    }));
    const { rows: visRows } = await pool.query('SELECT app_id, group_name FROM app_visibility');

    const rulesByApp = new Map();
    for (const { app_id, group_name } of visRows) {
      if (!rulesByApp.has(app_id)) rulesByApp.set(app_id, []);
      rulesByApp.get(app_id).push(group_name);
    }
    const withVis = apps.map((app) => ({ ...app, groups: rulesByApp.get(app.id) || [] }));

    if (user.isAdmin) return res.json(withVis);

    const visible = withVis.filter((app) => app.available && canSee(user, app.groups));
    res.json(visible);
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/apps
router.post('/', requireAdmin, logoUpload.single('logo'), async (req, res) => {
  const parsed = AppSchema.safeParse({ ...req.body, groups: parseGroups(req.body.groups) });
  if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });

  try {
    const { groups, file_id: fileId, ...data } = parsed.data;
    if (data.kind === 'file' && !fileId) throw new UserError('Choose a file', 400, 'file_missing');
    if (req.file) data.logo_url = await saveUpload(req.file.buffer, req.file.mimetype);

    // One transaction: a tile must never exist, even briefly, without its
    // groups (it would be visible to everyone) or without its file
    const appId = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO apps (name, url, description, logo_url, open_new_tab, sort_order, category_id, kind, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [data.name, data.url, data.description, data.logo_url, data.open_new_tab, data.sort_order, data.category_id ?? null,
          data.kind, data.expires_at ?? null]
      );
      await setGroups(rows[0].id, groups, client);
      if (data.kind === 'file') await files.attach(client, fileId, rows[0].id);
      return rows[0].id;
    });
    void log(req.session.user, 'app.create', { appId, name: data.name });
    res.status(201).json({ id: appId, ...data, groups });
  } catch (err) {
    failed(res, err);
  }
});

// PUT /api/apps/reorder — must be before /:id
router.put('/reorder', requireAdmin, async (req, res) => {
  const schema = z.array(z.object({ id: z.number(), sort_order: z.number() }));
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });

  try {
    await withTransaction(async (client) => {
      for (const { id, sort_order } of parsed.data) {
        await client.query('UPDATE apps SET sort_order = $1 WHERE id = $2', [sort_order, id]);
      }
    });
    res.status(204).end();
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/apps/upload-logo — upload a logo file, returns { url } (used by bulk logo assignment)
router.post('/upload-logo', requireAdmin, logoUpload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing file' });
  try {
    const url = await saveUpload(req.file.buffer, req.file.mimetype);
    res.json({ url });
  } catch (err) {
    serverError(res, err);
  }
});

// PUT /api/apps/bulk — bulk update category_id, groups and/or logo_url on multiple apps
router.put('/bulk', requireAdmin, async (req, res) => {
  const schema = z.object({
    ids: z.array(z.coerce.number().int()).min(1),
    set: z.object({
      category_id: z.coerce.number().int().nullable().optional(),
      groups: z.array(z.string()).optional(),
      groups_mode: z.enum(['replace', 'add', 'remove']).optional().default('replace'),
      logo_url: z.string().max(500).optional(),
    }).refine((s) => 'category_id' in s || 'groups' in s || 'logo_url' in s, { message: 'At least one field must be modified' }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });

  const { ids, set } = parsed.data;
  try {
    await withTransaction(async (client) => {
      if ('category_id' in set) {
        await client.query('UPDATE apps SET category_id = $1 WHERE id = ANY($2)', [set.category_id ?? null, ids]);
      }
      if ('logo_url' in set) {
        await client.query('UPDATE apps SET logo_url = $1 WHERE id = ANY($2)', [set.logo_url, ids]);
      }
      if ('groups' in set) {
        const mode = set.groups_mode || 'replace';
        if (mode === 'replace') {
          // Clear all existing groups and replace them
          for (const id of ids) {
            await client.query('DELETE FROM app_visibility WHERE app_id = $1', [id]);
            for (const g of set.groups) {
              await client.query('INSERT INTO app_visibility (app_id, group_name) VALUES ($1, $2)', [id, g]);
            }
          }
        } else if (mode === 'add') {
          // Add the groups without touching existing ones
          for (const id of ids) {
            for (const g of set.groups) {
              await client.query(
                'INSERT INTO app_visibility (app_id, group_name) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [id, g]
              );
            }
          }
        } else if (mode === 'remove') {
          // Remove only the specified groups
          if (set.groups.length) {
            await client.query(
              'DELETE FROM app_visibility WHERE app_id = ANY($1) AND group_name = ANY($2)',
              [ids, set.groups]
            );
          }
        }
      }
    });
    void log(req.session.user, 'app.bulk_update', { count: ids.length, fields: Object.keys(set) });
    res.json({ ok: true, updated: ids.length });
  } catch (err) {
    serverError(res, err);
  }
});

// GET /api/apps/csv-template — download a CSV template for bulk import
router.get('/csv-template', requireAdmin, (req, res) => {
  const header = 'name,url,description,logo_url,open_new_tab,category_name,groups';
  const ex1 = 'Jira,https://jira.example.com,Issue tracking,,1,Development,dev-team|admin';
  const ex2 = 'GitLab,https://gitlab.example.com,Code repositories,,1,,dev-team';
  const csv = [header, ex1, ex2].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="dashboard-apps-template.csv"');
  res.send(csv);
});

// POST /api/apps/import-csv — bulk create apps from a CSV file
router.post('/import-csv', requireAdmin, csvUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing file' });

  const text = req.file.buffer.toString('utf-8');
  const rows = parseCSV(text);
  if (rows.length === 0) return res.status(400).json({ error: 'Empty CSV or header-only' });

  let catByName;
  try {
    const { rows: catRows } = await pool.query('SELECT id, name FROM categories');
    catByName = new Map(catRows.map((c) => [c.name.toLowerCase(), c.id]));
  } catch (err) {
    return serverError(res, err);
  }

  let imported = 0;
  const errors = [];

  for (const row of rows) {
    const rowNum = row._row;
    try {
      const catName = (row.category_name || '').trim();
      const categoryId = catName ? (catByName.get(catName.toLowerCase()) ?? null) : null;
      const groups = row.groups ? row.groups.split('|').map((g) => g.trim()).filter(Boolean) : [];

      const parsed = AppSchema.safeParse({
        name: row.name,
        url: row.url,
        description: row.description || '',
        logo_url: row.logo_url || '',
        open_new_tab: row.open_new_tab !== undefined ? row.open_new_tab : 1,
        category_id: categoryId,
        groups,
      });
      if (!parsed.success) {
        const msg = Object.values(parsed.error.flatten().fieldErrors).flat().join(', ');
        errors.push({ row: rowNum, message: msg });
        continue;
      }

      const { rows: inserted } = await pool.query(
        `INSERT INTO apps (name, url, description, logo_url, open_new_tab, sort_order, category_id)
         VALUES ($1,$2,$3,$4,$5,(SELECT COALESCE(MAX(sort_order),0)+1 FROM apps),$6) RETURNING id`,
        [parsed.data.name, parsed.data.url, parsed.data.description, parsed.data.logo_url,
          parsed.data.open_new_tab, parsed.data.category_id ?? null]
      );
      await setGroups(inserted[0].id, parsed.data.groups);
      imported++;
    } catch (err) {
      errors.push({ row: rowNum, message: err.message });
    }
  }

  void log(req.session.user, 'app.import_csv', { count: imported, errors: errors.length });
  res.json({ imported, errors });
});

// POST /api/apps/:id/access — fire-and-forget audit when user opens an app
// One row per click: capped per user so a script cannot flood the audit log
const accessLimit = limit('access:', 10 * 60_000, 60, 'Too many requests, please wait before retrying.', {
  keyGenerator: (req) => `user:${req.session.user.email || req.session.user.sub}`,
});

router.post('/:id/access', requireAuth, accessLimit, async (req, res) => {
  const id = Number(req.params.id);
  try {
    // Only tiles this user may see: the id comes from the client
    const app = await visibleApp(req.session.user, id);
    if (app) void log(req.session.user, 'app.access', { appId: id, name: app.name, url: app.url });
  } catch (_) {}
  res.status(204).end();
});

// PUT /api/apps/:id
router.put('/:id', requireAdmin, logoUpload.single('logo'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows: ex } = await pool.query('SELECT * FROM apps WHERE id = $1', [id]);
    if (!ex.length) return res.status(404).json({ error: 'Not found' });

    // A tile keeps its kind: a link never becomes a file, nor the reverse
    const parsed = AppSchema.safeParse({ ...req.body, kind: ex[0].kind, groups: parseGroups(req.body.groups) });
    if (!parsed.success) return res.status(400).json({ error: parsed.error.format() });

    const { groups, file_id: fileId, ...data } = parsed.data;
    if (data.expires_at === undefined) data.expires_at = ex[0].expires_at;
    if (req.file) data.logo_url = await saveUpload(req.file.buffer, req.file.mimetype);

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE apps SET name=$1, url=$2, description=$3, logo_url=$4,
         open_new_tab=$5, sort_order=$6, category_id=$7, expires_at=$8 WHERE id=$9`,
        [data.name, data.url, data.description, data.logo_url, data.open_new_tab, data.sort_order, data.category_id ?? null,
          data.expires_at, id]
      );
      await setGroups(id, groups, client);
      // Left out: the tile keeps its file
      if (data.kind === 'file' && fileId) await files.attach(client, fileId, id);
    });
    void log(req.session.user, 'app.update', { appId: id, name: data.name, ...(fileId ? { newFile: true } : {}) });
    res.json({ id, ...data, groups });
  } catch (err) {
    failed(res, err);
  }
});

// DELETE /api/apps/:id
router.delete('/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query('SELECT name FROM apps WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    await pool.query('DELETE FROM apps WHERE id = $1', [id]);
    void log(req.session.user, 'app.delete', { appId: id, name: rows[0].name });
    res.status(204).end();
  } catch (err) {
    serverError(res, err);
  }
});

function failed(res, err) {
  if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
  serverError(res, err);
}

async function setGroups(appId, groups, db = pool) {
  await db.query('DELETE FROM app_visibility WHERE app_id = $1', [appId]);
  for (const g of groups) {
    await db.query('INSERT INTO app_visibility (app_id, group_name) VALUES ($1, $2)', [appId, g]);
  }
}

function parseGroups(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return raw.split(',').map((s) => s.trim()).filter(Boolean); }
  }
  return [];
}

function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]);
  return lines.slice(1)
    .filter((l) => l.trim())
    .map((line, i) => {
      const values = splitCsvLine(line);
      const obj = { _row: i + 2 };
      headers.forEach((h, j) => { obj[h.trim()] = (values[j] || '').trim(); });
      return obj;
    });
}

function splitCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current); current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

module.exports = router;
