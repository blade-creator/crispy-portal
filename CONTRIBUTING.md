# Contributing to Crispy Portal

Thank you for your interest in contributing.

## Contributor Licence Agreement (CLA)

**By submitting a pull request or any other contribution to this repository,
you agree to the following:**

1. You grant the copyright holder (blade-creator) a perpetual, worldwide,
   non-exclusive, royalty-free licence to use, reproduce, modify, distribute,
   sublicence, and otherwise exploit your contribution under any licence,
   including proprietary and commercial licences.
2. You confirm that you have the right to grant this licence (i.e. you are the
   original author or have the necessary permissions).
3. Your contribution remains available to all users under the AGPL-3.0 licence
   of the Community Edition.

This CLA is necessary to preserve the dual-licence model (AGPL community +
commercial enterprise) and to allow the project to continue being developed
sustainably.

---

## How to contribute

### Reporting a security problem

Never in a public issue: follow [SECURITY.md](SECURITY.md).

### Reporting a bug

Open an issue with:
- The exact error message or screenshot
- Steps to reproduce
- Your environment (Docker version, OS, node count)

### Submitting a patch

1. Fork the repository
2. Create a branch: `git checkout -b fix/describe-the-fix`
3. Make your changes
4. Run the smoke tests: `ops/smoke.sh http://localhost` (requires a running stack)
5. Open a pull request with a clear description

### Running locally (dev mode)

```bash
# Terminal 1 — backend (requires a running Postgres)
cd backend
npm install
DATABASE_URL=postgresql://dashboard:password@localhost:5432/dashboard \
  SESSION_SECRET=dev-secret-32-chars-min-xxxxxxxx \
  APP_SECRET_KEY=dev-key-32-chars-min-xxxxxxxxxx \
  ADMIN_BOOTSTRAP_EMAIL=admin@example.com \
  ADMIN_BOOTSTRAP_PASSWORD=dev-temporary-password \
  npm run dev

# Terminal 2 — frontend
cd frontend
npm install
npm run dev
# Open http://localhost:5173
# First administrator: http://localhost:5173/debug-admin
```

### Tests

Continuous integration (`.github/workflows/ci.yml`) runs `npm audit`, builds and
scans the images, then runs `ops/smoke.sh` and
`.github/tests/local-admins.js` (local administrator accounts) and
`.github/tests/https.js` (certificates, redirect) against a fresh stack. These two
modify the installation: never run them on a real one.

In dev mode there is no HAProxy: certificate handling is inactive unless
`TLS_DIR` names a writable folder.

### Project layout

| Directory | Contents |
|-----------|----------|
| `backend/src/routes/` | Express route handlers |
| `backend/src/auth/` | OIDC and SAML providers |
| `backend/src/lib/` | Crypto, audit, rate limits, local accounts, TOTP, HTTPS certificates, outbound address checks |
| `backend/src/db/migrations/` | SQL migrations, applied in order at startup |
| `frontend/src/pages/` | Login, Dashboard, Admin, DebugAdmin |
| `frontend/src/components/` | Reusable UI components |
| `frontend/src/locales/` | i18n catalogs (en.json, fr.json) |
| `ops/` | Shell scripts for backup, scan, update, doctor |
| `docs/` | User and operator documentation (index: `docs/README.md`) |
| `ha/` | Patroni / HAProxy / keepalived config templates |

### Adding a translation string

1. Add the key and English value to `frontend/src/locales/en.json`
2. Add the French translation to `frontend/src/locales/fr.json`
3. Use `t('your.key')` in the component (`useTranslation()` hook)

---

## Releasing a version (maintainer)

1. Raise the version in `backend/package.json` and `frontend/package.json` (and
   their lock files), and write its section in `CHANGELOG.md`
   (`## X.Y.Z — date`).
2. Commit, push, and wait for the CI to pass.
3. Tag and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

The **Release** workflow then publishes the GitHub Release: the archive
`crispy-portal-X.Y.Z.tar.gz`, its `.sha256` fingerprint and the CHANGELOG
section. For a tag that already exists: **Actions → Release → Run workflow**.

## Code style

- No TypeScript (plain JavaScript + JSDoc comments where needed)
- No unnecessary abstractions — keep components flat and readable
- No i18n library on the backend — API error messages are English-only strings
