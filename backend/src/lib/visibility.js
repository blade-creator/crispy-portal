'use strict';

// Which tiles a user may see.
//
// A tile with no group in app_visibility is visible to everyone; otherwise the
// user must belong to one of its groups. Administrators see every tile. The
// list (GET /api/apps) applies the same rule to all tiles at once; this helper
// checks a single tile, for the routes that take a tile id from the client
// (favorites, access log): a hidden tile must behave as if it did not exist.

const { pool } = require('../db');

const canSee = (user, groups) =>
  Boolean(user?.isAdmin) || groups.length === 0 || (user?.groups || []).some((g) => groups.includes(g));

// Returns the tile ({ id, name, url }) when the user may see it, otherwise null
async function visibleApp(user, appId) {
  if (!Number.isInteger(appId) || appId <= 0) return null;
  const { rows } = await pool.query('SELECT id, name, url FROM apps WHERE id = $1', [appId]);
  if (!rows.length) return null;
  const { rows: vis } = await pool.query('SELECT group_name FROM app_visibility WHERE app_id = $1', [appId]);
  return canSee(user, vis.map((v) => v.group_name)) ? rows[0] : null;
}

module.exports = { canSee, visibleApp };
