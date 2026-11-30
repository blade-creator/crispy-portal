'use strict';

const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../db');
const { requireAuth, requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');

const router = express.Router();

const CategorySchema = z.object({
  name: z.string().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#6366f1'),
  sort_order: z.coerce.number().int().optional().default(0),
});

// GET /api/categories
router.get('/', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.*, COUNT(a.id)::int AS app_count
       FROM categories c LEFT JOIN apps a ON a.category_id = c.id
       GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/categories
router.post('/', requireAdmin, express.json(), async (req, res) => {
  const parsed = CategorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });
  try {
    const { name, color, sort_order } = parsed.data;
    const { rows } = await pool.query(
      'INSERT INTO categories (name, color, sort_order) VALUES ($1, $2, $3) RETURNING id',
      [name, color, sort_order]
    );
    log(req.session.user, 'category.create', { name });
    res.status(201).json({ id: rows[0].id, name, color, sort_order, app_count: 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/categories/reorder — must be before /:id
router.put('/reorder', requireAdmin, express.json(), async (req, res) => {
  const schema = z.array(z.object({ id: z.number(), sort_order: z.number() }));
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Format invalide' });
  try {
    await withTransaction(async (client) => {
      for (const { id, sort_order } of parsed.data) {
        await client.query('UPDATE categories SET sort_order = $1 WHERE id = $2', [sort_order, id]);
      }
    });
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/categories/:id
router.put('/:id', requireAdmin, express.json(), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows: ex } = await pool.query('SELECT id FROM categories WHERE id = $1', [id]);
    if (!ex.length) return res.status(404).json({ error: 'Introuvable' });
    const parsed = CategorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });
    const { name, color, sort_order } = parsed.data;
    await pool.query('UPDATE categories SET name=$1, color=$2, sort_order=$3 WHERE id=$4', [name, color, sort_order, id]);
    log(req.session.user, 'category.update', { id, name });
    res.json({ id, name, color, sort_order });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/categories/:id
router.delete('/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query('SELECT name FROM categories WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    await pool.query('UPDATE apps SET category_id = NULL WHERE category_id = $1', [id]);
    await pool.query('DELETE FROM categories WHERE id = $1', [id]);
    log(req.session.user, 'category.delete', { id, name: rows[0].name });
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
