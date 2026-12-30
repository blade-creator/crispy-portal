'use strict';

// Which tiles a user may see.
//
// A tile with no group in app_visibility is visible to everyone; otherwise the
// user must belong to one of its groups. A tile whose end date has passed
// (expires_at), or a file tile without its file, is hidden from users.
// Administrators see every tile. The
// list (GET /api/apps) applies the same rule to all tiles at once; this helper
// checks a single tile, for the routes that take a tile id from the client
// (favorites, access log, file download): a hidden tile must behave as if it did not exist.

const { pool } = require('../db');

const canSee = (user, groups) =>
  Boolean(user?.isAdmin) || groups.length === 0 || (user?.groups || []).some((g) => groups.includes(g));

// SQL condition (tile "a"): shown to users today, whatever their groups. The
// clock is the database's, the same for every node.
const AVAILABLE = `((a.expires_at IS NULL OR a.expires_at > now())
  AND (a.kind = 'link' OR EXISTS (SELECT 1 FROM app_files f WHERE f.app_id = a.id)))`;

// Returns the tile ({ id, name, url, kind }) when the user may see it, otherwise null
async function visibleApp(user, appId) {
  if (!Number.isInteger(appId) || appId <= 0) return null;
  const { rows } = await pool.query(`SELECT a.id, a.name, a.url, a.kind, ${AVAILABLE} AS available FROM apps a WHERE a.id = $1`, [appId]);
  if (!rows.length) return null;
  const { available, ...app } = rows[0];
  if (!available && !user?.isAdmin) return null;
  const { rows: vis } = await pool.query('SELECT group_name FROM app_visibility WHERE app_id = $1', [appId]);
  return canSee(user, vis.map((v) => v.group_name)) ? app : null;
}

module.exports = { AVAILABLE, canSee, visibleApp };
