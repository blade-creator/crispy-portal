'use strict';

// Limits of the administrators' sessions, local and SSO:
// - without activity for the time set in the Authentication screen
//   (admin_idle_minutes, 30 by default), the session is closed;
// - whatever the activity, it is closed MAX_MINUTES after the sign-in.
// Plain users keep the general limit (SESSION_MAX_AGE_HOURS).
//
// What counts as activity: every request, except those the interface sends by
// itself. These carry the header "X-Background: 1" and only read the state: a
// page left open that refreshes itself must not keep the session alive. A new
// automatic refresh in the interface has to send it too (frontend/src/api.js).
//
// The interface asks for the time left (GET /api/session) to warn before the
// end, but the decision is made here, at each request.
//
// An SSO administrator goes through the identity provider again every hour
// (checkSsoAdmin in auth/middleware.js), which opens a new session: the time of
// the first sign-in is carried over (carriedStart, keepStart), otherwise the
// maximum would never be reached.

const { pool, getSetting } = require('../db');
const { log } = require('./audit');
const { serverError } = require('./errors');

const IDLE_DEFAULT = 30;
const IDLE_MIN = 5;
const MAX_MINUTES = 4 * 60;

// A value that cannot be used (imported by hand…) gives the default, never "no limit"
function idleMinutes(value) {
  const minutes = /^\d{1,3}$/.test(value ?? '') ? Number(value) : 0;
  return minutes >= IDLE_MIN && minutes <= MAX_MINUTES ? minutes : IDLE_DEFAULT;
}

// adminRecheck: an SSO administrator whose right waits to be confirmed
const isAdminSession = (user) => Boolean(user && (user.isAdmin || user.adminRecheck || user.local));

const ALIVE = `sid = $1 AND seen_at > now() - make_interval(mins => $2)
  AND started_at > now() - make_interval(mins => $3)`;
const TIMES = `extract(epoch FROM started_at) AS started,
  extract(epoch FROM seen_at - now()) + $2 * 60 AS idle_left,
  extract(epoch FROM started_at - now()) + $3 * 60 AS max_left`;

async function checkAdminSession(req, res, next) {
  const user = req.session?.user;
  if (!isAdminSession(user)) return next();
  try {
    const params = [req.sessionID, idleMinutes(await getSetting('admin_idle_minutes')), MAX_MINUTES];
    const { rows } = await pool.query(req.get('X-Background')
      ? `SELECT ${TIMES} FROM session WHERE ${ALIVE}`
      : `UPDATE session SET seen_at = now() WHERE ${ALIVE} RETURNING ${TIMES}`, params);
    if (rows.length) {
      req.adminSession = {
        startedAt: Number(rows[0].started),
        idleLeft: Math.floor(rows[0].idle_left),
        maxLeft: Math.floor(rows[0].max_left),
      };
      return next();
    }
    // DELETE … RETURNING: of several requests at once, only one records the end
    const ended = await pool.query(
      'DELETE FROM session WHERE sid = $1 RETURNING started_at <= now() - make_interval(mins => $2) AS max',
      [req.sessionID, MAX_MINUTES]);
    const reason = ended.rows[0]?.max ? 'max' : 'idle';
    if (ended.rows.length) void log(user, 'auth.timeout', { reason });
    await new Promise((resolve, reject) => { req.session.regenerate((err) => (err ? reject(err) : resolve())); });
    // Read by the refusals (auth/middleware.js); local: they sign in on another page
    req.sessionEnded = { error: 'Session ended: sign in again', code: `session_${reason}`, local: Boolean(user.local) };
    next();
  } catch (err) {
    serverError(res, err);
  }
}

// The start of the session in progress, to put in a sign-in under way: a number
// of seconds, or null outside an administrator's session
const carriedStart = (req) => (req.adminSession ? Math.floor(req.adminSession.startedAt) : null);

// Gives the new session the start of the previous one. It comes back through
// the browser (SAML), so it can only shorten the session, and a value out of
// range is ignored.
async function keepStart(sid, startedAt) {
  if (!Number.isInteger(startedAt)) return;
  await pool.query(
    `UPDATE session SET started_at = to_timestamp($2)
     WHERE sid = $1 AND to_timestamp($2) < started_at AND to_timestamp($2) > now() - make_interval(mins => $3)`,
    [sid, startedAt, MAX_MINUTES]);
}

module.exports = { checkAdminSession, carriedStart, keepStart, idleMinutes, isAdminSession, IDLE_MIN, MAX_MINUTES };
