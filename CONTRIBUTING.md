# Contributing to Crispy Portal

Thank you for your interest in contributing.

## Contributor Licence Agreement (CLA)

Before your first pull request can be merged, you sign the
[Contributor Licence Agreement](CLA.md). A bot (CLA Assistant) posts a link on
the pull request: signing takes one click with your GitHub account, and covers
all your later contributions.

In short: you keep the copyright of your work; you allow the maintainer to
distribute it under the project's licence (AGPL-3.0) and under other licences,
including commercial ones; and you confirm that you have the right to contribute
it. Your contribution stays available to everyone under the AGPL-3.0.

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
4. Run the unit tests: `cd backend && node --test test/*.test.js` (no database
   needed), then the smoke tests on a running stack: `sudo sh ops/smoke.sh http://localhost`
5. Open a pull request with a clear description

### Running locally (dev mode)

Node.js 24, as in the images and the CI.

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

Continuous integration (`.github/workflows/ci.yml`) runs on each pull request:

- a secret scan of the history (gitleaks);
- ShellCheck on the shell scripts and Hadolint on the Dockerfiles: any remark
  fails the CI and shows as an annotation on the pull request. Check locally
  with `shellcheck *.sh ops/*.sh ha/*.sh`. A justified exception goes next to
  the line, with its reason (`# shellcheck disable=SCxxxx  # reason`);
- `npm audit` and the backend unit tests (`backend/test/`, with imitations of the
  database and of the domain host APIs);
- the build and the vulnerability scan of the images (Trivy);
- on a fresh stack: `ops/smoke.sh`, `.github/tests/local-admins.js` (local
  administrator accounts), `.github/tests/https.js` (certificates, certificate
  request with `csr.js`, redirect, automatic certificate against a test
  authority), `.github/tests/api.js` (public API: tokens, address lists, rights,
  tiles and categories), `.github/tests/files.js` (file tiles),
  `.github/tests/session.js` (end of administrators' sessions), a backup and its
  restore test, `ops/doctor.sh`, the log limits and the audit retention, and checks that
  the secrets stay out of the containers that do not need them.

OpenSSF Scorecard (`.github/workflows/scorecard.yml`) rates the practices of
the repository and puts its results in the Security tab (report only).

The `.github/tests/` scripts modify the installation: never run them on a
real one. A SQL query is only proven on a real database: when you add one, check
it in the CI too, the imitation of the unit tests does not run SQL.

In dev mode there is no HAProxy: certificate handling is inactive unless
`TLS_DIR` names a writable folder.

### Project layout

| Directory | Contents |
|-----------|----------|
| `backend/src/routes/` | Express route handlers |
| `backend/src/auth/` | OIDC and SAML providers |
| `backend/src/lib/` | Crypto, audit, rate limits, local accounts, TOTP, end of administrators' sessions, HTTPS certificates and requests (CSR), files of the tiles, outbound address checks, API tokens, visitor address behind HAProxy |
| `backend/src/db/migrations/` | SQL migrations, applied in order at startup |
| `frontend/src/pages/` | Login, Dashboard, Admin, DebugAdmin |
| `frontend/src/components/` | Reusable UI components |
| `frontend/src/locales/` | i18n catalogues (en.json, fr.json) |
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
`crispy-portal-X.Y.Z.tar.gz`, its `.sha256` fingerprint, `install.sh` and the
CHANGELOG section. `https://crispyportal.com/install.sh` leads to the
`install.sh` of the latest release. For a tag that already exists: **Actions → Release → Run workflow**.

## Updating the components (maintainer)

What fixes the vulnerabilities reported by `ops/scan.sh` and the CI, in the code
of Crispy Portal (administrators get them with the next version):

- **npm dependency** (backend or frontend): `npm update <package>` in the
  relevant directory, then check the build (`sudo docker compose build app`).
- **Image used as it is** (HAProxy, etcd): bump the tag **and** the digest in
  `docker-compose.yml` (search for `@sha256:`) once the official image carries
  the fix. These images are not rebuilt on purpose.
- **Base image of an image we build** (`Dockerfile`, `ha/Dockerfile.patroni`):
  bump the tag and the digest. Their Alpine and Debian fixes are already
  installed at each build (`apk upgrade`, `apt-get upgrade`).
- **Patroni or one of its Python dependencies**: exact versions and their
  fingerprints are in `ha/patroni-requirements.txt` (Dependabot proposes the
  updates).

A newer version can break the application, especially across a major version:
run the CI and test on a cluster before releasing.

## Code style

- No TypeScript (plain JavaScript + JSDoc comments where needed)
- No unnecessary abstractions — keep components flat and readable
- No i18n library on the backend — API error messages are English-only strings
