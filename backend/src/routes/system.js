'use strict';

const express = require('express');
const { requireAdmin } = require('../auth/middleware');
const { pool } = require('../db');
const { getClusterStatus } = require('../lib/cluster');
const { state: acmeState } = require('../lib/acme');

const { serverError } = require('../lib/errors');

const router = express.Router();

// Component image manifest (injected at build time via Docker ARG)
// Fallback: hard-coded version labels (updated on version bumps)
const BUILD_VERSION  = process.env.BUILD_VERSION  || require('../../package.json').version;
// A real date only: images built without ops/update.sh carry "unknown"; the
// Dockerfile then records the date the image was built
const isDate = (value) => Boolean(value) && !Number.isNaN(Date.parse(value));
const BUILD_DATE = [process.env.BUILD_DATE, readBuildDate()].find(isDate) || null;
const BUILD_COMMIT = process.env.BUILD_COMMIT && process.env.BUILD_COMMIT !== 'unknown' ? process.env.BUILD_COMMIT : null;

function readBuildDate() {
  try { return require('node:fs').readFileSync(require('node:path').join(__dirname, '../../.build-date'), 'utf8').trim(); } catch { return null; }
}

const IMAGE_MANIFEST = {
  app:     { image: 'crispy-portal',            tag: BUILD_VERSION },
  patroni: { image: 'postgres',                tag: '16'          },
  etcd:    { image: 'quay.io/coreos/etcd',     tag: 'v3.6.17'     },
  haproxy: { image: 'haproxy',                 tag: '3.2-alpine'  },
  node:    { image: 'node',                    tag: '24-alpine'   },
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /version — public (external monitoring, no auth). Component versions are
// reserved to administrators (/health): they would help target known flaws.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/version', (req, res) => {
  res.json({ version: BUILD_VERSION, buildDate: BUILD_DATE, commit: BUILD_COMMIT });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/system/health — admin only (contains internal information)
// ─────────────────────────────────────────────────────────────────────────────
router.get('/health', requireAdmin, async (req, res) => {
  const result = {
    ok:         true,
    uptime:     Math.floor(process.uptime()),
    version:    BUILD_VERSION,
    buildDate:  BUILD_DATE,
    commit:     BUILD_COMMIT,
    components: {},
  };

  // ── Database ───────────────────────────────────────────────────────────────
  try {
    const [ping, recovery, migrations] = await Promise.all([
      pool.query('SELECT 1'),
      pool.query('SELECT pg_is_in_recovery() AS replica'),
      pool.query('SELECT COUNT(*) AS n FROM schema_migrations'),
    ]);
    result.components.database = {
      ok:         true,
      primary:    !recovery.rows[0].replica,  // false = replica (read-only)
      migrations: Number.parseInt(migrations.rows[0].n, 10),
    };
  } catch (err) {
    result.ok = false;
    result.components.database = { ok: false, error: err.message };
  }

  // ── Last backup (marker written by ops/backup.sh) ─────────────────────────
  try {
    const { rows } = await pool.query(
      "SELECT value FROM settings WHERE key = 'last_backup_at'"
    );
    result.lastBackup = rows[0]?.value || null;
  } catch {
    result.lastBackup = null;
  }

  // ── Last CVE scan (marker written by ops/scan.sh) ─────────────────────
  try {
    const { rows } = await pool.query(
      "SELECT value FROM settings WHERE key = 'last_scan_at'"
    );
    result.lastScan = rows[0]?.value || null;
  } catch {
    result.lastScan = null;
  }

  // ── Detailed CVE scan results ─────────────────────────────────────────────
  try {
    const { rows } = await pool.query(
      "SELECT value FROM settings WHERE key = 'last_scan_result'"
    );
    result.lastScanResult = rows[0]?.value ? JSON.parse(rows[0].value) : null;
  } catch {
    result.lastScanResult = null;
  }

  // ── Certificate from a certification authority (ACME) ────────────────────
  try {
    const acme = await acmeState();
    result.acme = acme && acme.enabled ? {
      status: acme.status, actionRequired: acme.actionRequired, validTo: acme.validTo,
      renewAt: acme.renewAt, lastError: acme.lastError,
    } : null;
  } catch {
    result.acme = null;
  }

  result.node = process.version;
  result.images = IMAGE_MANIFEST;
  res.status(result.ok ? 200 : 503).json(result);
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/system/cluster — admin only: standalone / HA status of every node
// ─────────────────────────────────────────────────────────────────────────────
router.get('/cluster', requireAdmin, async (_req, res) => {
  try {
    res.json(await getClusterStatus());
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
