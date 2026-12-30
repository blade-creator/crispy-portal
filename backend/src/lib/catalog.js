'use strict';

// Applications (tiles) and categories, as the public API sees them
// (routes/api-v1.js). Each change runs in one transaction: an application is
// never left with half of its groups.
//
// The shape returned for an application:
//   { id, name, url, description, logo_url, open_new_tab (boolean),
//     sort_order, category_id, groups: [..], created_at, kind, expires_at,
//     file: { name, size } or null }
// kind 'file' (a tile that gives a file to download): the API reads and
// changes the tile, not its file, which only the interface uploads. Such a
// tile has no address: a url in PATCH, and PUT, are refused.
// and for a category: { id, name, color, sort_order, app_count }.
//
// Schemas: the *Fields objects list every field with its rule; full() makes
// the ones a creation or a replacement needs required, partial() makes all
// optional (PATCH). Keep docs/openapi.yaml in step when a field changes.

const { z } = require('zod');
const { pool, withTransaction } = require('../db');
const { safeLink } = require('./links');
const { UserError } = require('./errors');

// A logo is an uploaded file (/uploads/<id>, see PUT /api/v1/apps/{id}/logo)
// or an http(s) address; empty for none
const UPLOAD_PATH = /^\/uploads\/[0-9a-f]{32}$/;
const logoUrl = z.string().trim().max(500).refine(
  (v) => v === '' || UPLOAD_PATH.test(v) || /^https?:\/\/[^\s]+$/i.test(v),
  'logo_url must be empty, an /uploads/ path or an http(s) address'
);

const groupName = z.string().trim().min(1).max(200);

const AppFields = {
  name: z.string().trim().min(1).max(100),
  url: z.string().trim().max(2000).url().refine(safeLink, 'This address type is not allowed'),
  description: z.string().max(300),
  logo_url: logoUrl,
  open_new_tab: z.boolean(),
  sort_order: z.number().int().min(-1_000_000).max(1_000_000),
  category_id: z.number().int().positive().nullable(),
  // Groups that see the tile; empty: everyone
  groups: z.array(groupName).max(100).transform((list) => [...new Set(list)]),
  // Users no longer see the tile after this date; null: no end
  expires_at: z.iso.datetime({ offset: true }).nullable(),
};
const APP_DEFAULTS = { description: '', logo_url: '', open_new_tab: true, sort_order: 0, category_id: null, groups: [], expires_at: null };

const CategoryFields = {
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color must look like #6366f1'),
  sort_order: z.number().int().min(-1_000_000).max(1_000_000),
};
const CATEGORY_DEFAULTS = { color: '#6366f1', sort_order: 0 };

const full = (fields, required) => z.object(Object.fromEntries(Object.entries(fields)
  .map(([k, rule]) => [k, required.includes(k) ? rule : rule.optional()]))).strict();
const partial = (fields) => z.object(fields).partial().strict();

const AppCreate = full(AppFields, ['name', 'url']);
const AppPatch = partial(AppFields);
const CategoryCreate = full(CategoryFields, ['name']);
const CategoryPatch = partial(CategoryFields);

// zod error → one readable message ("url: Invalid url")
function check(schema, body) {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  throw new UserError(where + issue.message, 400, 'invalid_body');
}

// ── Applications ─────────────────────────────────────────────────────────────

const APP_SELECT = `SELECT a.id::int AS id, a.name, a.url, a.description, a.logo_url, a.open_new_tab = 1 AS open_new_tab,
  a.sort_order, a.category_id::int AS category_id, a.created_at, a.kind, a.expires_at,
  (SELECT json_build_object('name', f.name, 'size', f.size) FROM app_files f WHERE f.app_id = a.id) AS file,
  COALESCE(array_agg(v.group_name ORDER BY v.group_name) FILTER (WHERE v.group_name IS NOT NULL), '{}') AS groups
  FROM apps a LEFT JOIN app_visibility v ON v.app_id = a.id`;

async function listApps({ categoryId } = {}) {
  const where = categoryId === undefined ? '' : categoryId === null ? 'WHERE a.category_id IS NULL' : 'WHERE a.category_id = $1';
  const { rows } = await pool.query(`${APP_SELECT} ${where} GROUP BY a.id ORDER BY a.sort_order, a.id`,
    categoryId ? [categoryId] : []);
  return rows;
}

async function getApp(id, db = pool) {
  const { rows } = await db.query(`${APP_SELECT} WHERE a.id = $1 GROUP BY a.id`, [id]);
  if (!rows.length) throw new UserError('Application not found', 404, 'not_found');
  return rows[0];
}

async function checkReferences(db, app) {
  if (app.category_id != null) {
    const { rows } = await db.query('SELECT 1 FROM categories WHERE id = $1', [app.category_id]);
    if (!rows.length) throw new UserError(`category_id: no category ${app.category_id}`, 400, 'invalid_body');
  }
  if (UPLOAD_PATH.test(app.logo_url)) {
    const { rows } = await db.query('SELECT 1 FROM uploads WHERE id = $1', [app.logo_url.slice('/uploads/'.length)]);
    if (!rows.length) throw new UserError('logo_url: no such uploaded file', 400, 'invalid_body');
  }
}

async function writeApp(db, id, app) {
  const values = [app.name, app.url, app.description, app.logo_url, app.open_new_tab ? 1 : 0, app.sort_order, app.category_id,
    app.expires_at];
  if (id === null) {
    const { rows } = await db.query(
      `INSERT INTO apps (name, url, description, logo_url, open_new_tab, sort_order, category_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, values);
    id = rows[0].id;
  } else {
    await db.query(
      `UPDATE apps SET name=$1, url=$2, description=$3, logo_url=$4, open_new_tab=$5, sort_order=$6, category_id=$7, expires_at=$8
       WHERE id=$9`, [...values, id]);
    await db.query('DELETE FROM app_visibility WHERE app_id = $1', [id]);
  }
  if (app.groups.length) {
    await db.query('INSERT INTO app_visibility (app_id, group_name) SELECT $1, unnest($2::text[])', [id, app.groups]);
  }
  return getApp(id, db);
}

async function createApp(body) {
  const app = { ...APP_DEFAULTS, ...check(AppCreate, body) };
  return withTransaction(async (db) => {
    await checkReferences(db, app);
    return writeApp(db, null, app);
  });
}

// PUT replaces (missing fields take their default value), PATCH changes only
// the fields given. Exception: a PUT without expires_at keeps the end date. A
// script written before 1.16.0 does not know this field, and must not reopen
// for good a temporary access.
async function updateApp(id, body, { replace }) {
  const changes = check(replace ? AppCreate : AppPatch, body);
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT id FROM apps WHERE id = $1 FOR UPDATE', [id]);
    if (!rows.length) throw new UserError('Application not found', 404, 'not_found');
    const current = await getApp(id, db);
    if (current.kind === 'file' && (replace || 'url' in changes)) {
      throw new UserError('This tile gives a file: change it with PATCH, without url', 409, 'file_tile');
    }
    const app = replace ? { ...APP_DEFAULTS, expires_at: current.expires_at, ...changes } : { ...current, ...changes };
    await checkReferences(db, app);
    return writeApp(db, id, app);
  });
}

async function deleteApp(id) {
  const { rows } = await pool.query('DELETE FROM apps WHERE id = $1 RETURNING name', [id]);
  if (!rows.length) throw new UserError('Application not found', 404, 'not_found');
  return rows[0];
}

async function setLogo(id, logoUrlValue) {
  const { rowCount } = await pool.query('UPDATE apps SET logo_url = $2 WHERE id = $1', [id, logoUrlValue]);
  if (!rowCount) throw new UserError('Application not found', 404, 'not_found');
  return getApp(id);
}

// ── Categories ───────────────────────────────────────────────────────────────

const CATEGORY_SELECT = `SELECT c.id::int AS id, c.name, c.color, c.sort_order, COUNT(a.id)::int AS app_count
  FROM categories c LEFT JOIN apps a ON a.category_id = c.id`;

async function listCategories() {
  const { rows } = await pool.query(`${CATEGORY_SELECT} GROUP BY c.id ORDER BY c.sort_order, c.id`);
  return rows;
}

async function getCategory(id, db = pool) {
  const { rows } = await db.query(`${CATEGORY_SELECT} WHERE c.id = $1 GROUP BY c.id`, [id]);
  if (!rows.length) throw new UserError('Category not found', 404, 'not_found');
  return rows[0];
}

async function createCategory(body) {
  const cat = { ...CATEGORY_DEFAULTS, ...check(CategoryCreate, body) };
  const { rows } = await pool.query(
    'INSERT INTO categories (name, color, sort_order) VALUES ($1, $2, $3) RETURNING id',
    [cat.name, cat.color, cat.sort_order]);
  return getCategory(rows[0].id);
}

async function updateCategory(id, body, { replace }) {
  const changes = check(replace ? CategoryCreate : CategoryPatch, body);
  return withTransaction(async (db) => {
    const current = await getCategory(id, db);
    const cat = replace ? { ...CATEGORY_DEFAULTS, ...changes } : { ...current, ...changes };
    await db.query('UPDATE categories SET name = $1, color = $2, sort_order = $3 WHERE id = $4',
      [cat.name, cat.color, cat.sort_order, id]);
    return getCategory(id, db);
  });
}

// The applications of a deleted category stay, without a category
async function deleteCategory(id) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('DELETE FROM categories WHERE id = $1 RETURNING name', [id]);
    if (!rows.length) throw new UserError('Category not found', 404, 'not_found');
    return rows[0];
  });
}

module.exports = {
  listApps, getApp, createApp, updateApp, deleteApp, setLogo,
  listCategories, getCategory, createCategory, updateCategory, deleteCategory,
  AppCreate, AppPatch, CategoryCreate, CategoryPatch, check,
};
