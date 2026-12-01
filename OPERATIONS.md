# Operations Guide — Crispy Portal

This guide is organised by **task**: what to do in a given situation, without
needing developer skills. For the initial installation, see `DEPLOYMENT.md`. For
SSO and tile configuration, see `ADMINISTRATION.md`.

---

## "It stopped working" → 30-second diagnosis

```bash
sudo ops/doctor.sh
```

This script checks everything (containers, database, Patroni cluster, TLS
certificate, disk space, last backup) and shows ✅/❌ with, for each problem, the
exact command to run.

See also the **System** panel in the administration interface.

---

## Update the application

```bash
sudo ops/update.sh
```

This script:
1. Validates `.env`
2. Runs a CVE scan (optional — can be skipped with `--skip-scan`)
3. **Backs up** the database automatically before anything else
4. Rebuilds and redeploys the containers
5. Checks that the app answers after deployment
6. **Rolls back automatically** if it does not answer within 5 minutes
7. Runs the smoke tests: if one fails, it stops in error and prints the rollback
   command (no automatic rollback: the new version may already have changed the database)

> **In HA mode (3 nodes)**, do not use `update.sh`: its check goes through the
> local HAProxy, which can answer thanks to another node even if this one has
> failed. Follow `DEPLOYMENT.md`, "Updating a cluster": one node at a time,
> replicas first, leader last.

---

## Backups

### Run a manual backup

```bash
ops/backup.sh
# Backups are stored in ./backups/ — kept 30 days by default
```

### Schedule the automatic backup (daily at 2 a.m.)

```bash
sudo ops/install-cron.sh
# Logs: ./backups/backup-cron.log
```

### Check that a backup can be restored (no risk)

```bash
ops/restore.sh --test backups/backup_dashboard_YYYYMMDD_HHMMSS.sql.gz
```

The dump is restored into a temporary database (`dashboard_restore_test`), its
row counts are printed (apps, categories, settings…), then the temporary
database is deleted. Current data is never touched. Do it once a month, and
after any change to the backup setup: an untested backup is not a backup.

### Restore from a backup

Run it from any node; the data goes to the primary and every node sees it.

1. Recommended, on the **other** nodes: `sudo docker compose stop app` (otherwise
   their users get errors during the few seconds of the restore; their
   connections are closed and they reconnect on their own)
2. On this node:
   ```bash
   ops/restore.sh backups/backup_dashboard_YYYYMMDD_HHMMSS.sql.gz
   ```
   Type `yes` to confirm. The script takes a safety backup first (in
   `backups/pre-restore/`) and stops if it fails. The restore runs in a single
   transaction: if the dump is broken, the database is left empty and the script
   prints the command that puts the safety backup back.
3. If you stopped them: `sudo docker compose start app` on the other nodes

> Users are logged out if the dump is older than their session.

> **Technical note** — `ops/backup.sh` does not load the `.env` file. The reason
> is explained in the `ops/backup.sh` script reference below.

---

## Security — CVEs and dependency updates

### Scan for vulnerabilities (Docker images + npm dependencies)

```bash
ops/scan.sh
# Output: prioritised list of HIGH/CRITICAL CVEs for exactly what is deployed
```

The scan uses **Trivy** (installed automatically if missing) and `npm audit` (run
in a Node container if npm is not installed on the host). It replaces checking CVEs
by hand. It can be run from any node: the result is saved on the primary and shown
by the web interface of the whole cluster. It describes the node it ran on.

### What to do about a HIGH/CRITICAL vulnerability?

> ⚠ **Check compatibility and test the build before any update.** A newer version
> of a package or image can break the application, especially across a major
> version change. Back up first (`ops/backup.sh`).

- **npm dependency** (backend or frontend): `npm update <package>` in the relevant
  directory, then `ops/update.sh`.
- **Docker image**: bump the tag + the digest in `Dockerfile` or
  `docker-compose.yml` (search for `@sha256:`), then `ops/update.sh`.
- See https://nvd.nist.gov/vuln for the details of a CVE.

> If the repository is hosted on GitHub: **Dependabot** (`.github/dependabot.yml`)
> automatically opens pull requests to update dependencies. Continuous integration
> checks that nothing breaks before you merge.

---

## Quick health check

```bash
# Smoke tests (healthz, readyz, login page, API authentication)
ops/smoke.sh

# Or directly with curl:
curl http://<IP>/healthz
curl http://<IP>/readyz
```

---

## Read the logs

```bash
# All containers
sudo docker compose logs -f

# A single service
sudo docker compose logs -f app
sudo docker compose logs -f patroni
sudo docker compose logs -f haproxy
sudo docker compose logs -f etcd
```

---

## Emergencies

### The app answers 503 Service Unavailable

```bash
sudo docker compose ps              # find the failing container
sudo docker compose logs haproxy    # does HAProxy have a healthy backend?
sudo docker compose logs app        # did the app start?
```

### The database is no longer reachable

```bash
sudo docker compose logs patroni
# Check which node is the primary:
for ip in <IP1> <IP2> <IP3>; do
  echo -n "$ip: "; curl -s http://$ip:8008/primary -o /dev/null -w "%{http_code}\n"
done
```

### No disk space left

```bash
df -h
sudo docker system prune            # removes unused images and containers
sudo docker volume ls               # list the volumes
```

### Full reset (data loss!)

```bash
sudo docker compose down -v         # removes containers AND volumes
sudo docker compose up -d --build
```

> Then restore from a backup: `ops/restore.sh <file.sql.gz>`

### An `ops/` script prints nothing

Symptom: `ops/backup.sh` or `ops/scan.sh` starts and returns to the prompt without
printing anything.

Typical cause: a sourced file (`.env`) contains an `exit` or a failing command;
with `set -eu`, the parent shell is killed before the first `echo`.

Diagnosis:
```bash
sh -x ops/backup.sh 2>&1 | head -40
# The trace stops at the last line executed before the script died
```

Solution: the current version of `backup.sh` no longer loads `.env` — if the
problem comes back after editing the script by hand, check that no `source .env`
or `. .env` without `|| true` has been reintroduced.

### Login: "Too many login attempts"

Local sign-in accepts 10 failed attempts per address, and 50 in total, every
15 minutes. Separately, all sign-in addresses (`/auth/…`) accept 20 requests per
minute per address. Wait for the window to end.

This limit is not the account lock (`ops/admin.sh unlock <email>`, see below).

To reset all the counters at once, on the node holding the database leader:
```bash
sudo docker compose exec patroni psql -U postgres -d dashboard \
  -c "DELETE FROM rate_limit_hits;"
```

### System panel: scan or backup marker missing

Symptom: the System panel shows "No backup recorded", or no CVE scan, although the
scripts have been run.

Possible causes:
- The script exited silently before the marker section (see above).
- The scan was **incomplete**: nothing is saved. Look for the `⚠` lines in its
  output.
- The database could not be written to (no primary, or HAProxy down) — the script
  prints the error. Results are saved through HAProxy, so any node can run it.
- The `settings` table does not exist (migration not applied):
  ```bash
  sudo docker compose exec patroni psql -U postgres -d dashboard \
    -c "SELECT key, value FROM settings;"
  ```

---

## Upgrading etcd 3.5 → 3.6

Do this once, on an installation running 3.5 (**3.5.32 at least**, an etcd
requirement). Once **all** members run 3.6, going back requires restoring the copy
taken before the upgrade.

### Standalone (1 node)

Expect a short interruption: without etcd, Patroni switches the database to
read-only.

```bash
sh ops/backup.sh
sudo docker compose pull etcd

# Cold copy of the etcd data
sudo docker compose stop etcd
sudo docker run --rm --volumes-from "$(sudo docker compose ps -aq etcd)" \
  -v "$PWD/backups:/b" alpine:3 tar czf /b/etcd-pre-3.6.tar.gz -C /etcd-data .

sudo docker compose up -d etcd
sudo docker compose exec -T etcd etcdctl endpoint status -w table
sudo docker compose up -d --build
sh ops/smoke.sh http://localhost
```

**Rollback**: restore the previous etcd `image:` line in `docker-compose.yml`,
then:

```bash
sudo docker compose stop etcd
sudo docker run --rm --volumes-from "$(sudo docker compose ps -aq etcd)" \
  -v "$PWD/backups:/b" alpine:3 \
  sh -c 'test -s /b/etcd-pre-3.6.tar.gz && rm -rf /etcd-data/* && tar xzf /b/etcd-pre-3.6.tar.gz -C /etcd-data'
sudo docker compose up -d etcd
```

### High availability (3 nodes)

1. Check that all 3 members are healthy.
2. Save a snapshot on the leader:
   `etcdctl snapshot save /etcd-data/pre-3.6.db`, then copy it out of the
   container with `docker compose cp`.
3. **One node at a time**: `sudo docker compose up -d etcd`, then wait until all
   3 members are healthy before moving to the next one.

As long as one member remains on 3.5, the cluster runs as 3.5 and returning to the
previous image remains possible.

---

## `ops/` script reference

All scripts are run from the project root directory (where `docker-compose.yml`
is). They print coloured output with ✅ / ✘ and return 0 (OK) or 1 (error).

---

### `ops/doctor.sh` — Full diagnosis

**When to use it:** the first thing to do when facing an unknown problem.

```bash
ops/doctor.sh
```

Checks, in order:
1. System prerequisites (Docker, Docker Compose v2)
2. Validity of `.env` (calls `check-env.sh`)
3. State of each container (`etcd`, `patroni`, `haproxy`, `app`)
4. etcd cluster: healthy endpoint, number of members
5. Patroni cluster: presence of a Leader, replicas
6. `dashboard` database present
7. Application endpoints `/healthz` and `/readyz`
8. Disk space (warning at 75%, critical at 90%)
9. Certificate presented on port 443 (warning < 30 days, error when expired
   or when HTTPS does not answer)
10. Last recorded backup: date, node that holds the file, and its path. The same
    answer is given on every node (the information is stored in the database)

Prints a summary box (`N error(s) · N warning(s)`) at the end. Returns 1 if at
least one error is detected.

---

### `ops/check-env.sh` — `.env` file validation

**When to use it:** before the first `docker compose up`, or after any change to
`.env`.

```bash
ops/check-env.sh                  # checks .env in the current directory
ops/check-env.sh /path/to/.env    # checks a specific file
```

Checks performed:
- Malformed lines (neither a `#` comment nor `KEY=value`)
- Duplicate keys
- Placeholder values left unchanged (`CHANGE_ME`, `your-secret`…)
- `SESSION_SECRET` and `APP_SECRET_KEY`: present, ≥ 32 characters, different from
  each other
- `ADMIN_BOOTSTRAP_EMAIL`: valid email format
- `NODE_IP`, `NODE_NAME`, `ETCD_INITIAL_CLUSTER`, `PATRONI_ETCD3_HOSTS`: present
- Postgres passwords: present, ≥ 12 characters

Returns 0 even with warnings, 1 if there are blocking errors.

---

### `ops/admin.sh` — Recover the access to the administration

**When to use it:** nobody can sign in to the administration (lost phone,
forgotten password, locked account, HTTPS redirect that locks everyone out).

```bash
ops/admin.sh list                        # accounts, verification, locks
ops/admin.sh unlock admin@example.com    # after too many failed attempts
ops/admin.sh reset-otp admin@example.com # new QR code at next sign-in
ops/admin.sh reset-password admin@example.com   # prints a temporary password
ops/admin.sh https-redirect off          # HTTP again (redirect and HSTS off)
```

Runs from any node and is recorded in the audit log (user `server-cli`).

---

### `ops/backup.sh` — Database backup

**When to use it:** manually before a risky operation, or scheduled through
`install-cron.sh`.

```bash
ops/backup.sh                        # dump into ./backups/, kept 30 days
ops/backup.sh /mnt/nas/backups 60    # custom destination and retention
```

What the script does:
1. Checks that the `patroni` container is reachable
2. Creates the destination directory if missing
3. Runs `pg_dump` through `docker compose exec` and compresses to `.sql.gz`
4. Deletes backups older than the configured retention
5. Writes the date, node name and file path to the database
   (`settings.last_backup_at`, `last_backup_node`, `last_backup_file`) → shown by
   `ops/doctor.sh`, and the date in the System panel

Name of the produced file: `backup_dashboard_YYYYMMDD_HHMMSS.sql.gz`

> **Note:** the script uses `DB=dashboard` and `PGUSER=postgres` directly without
> loading `.env`. Reason: in `sh`, `. .env` looks for the file in the `PATH` and
> not in the current folder, which stops the script; in addition, the shell would
> interpret the values in the file.

---

### `ops/restore.sh` — Restore from a backup

**When to use it:** after data loss (restore), or to check a backup (`--test`).

```bash
ops/restore.sh --test backups/backup_dashboard_20261128_020000.sql.gz   # no risk
ops/restore.sh backups/backup_dashboard_20261128_020000.sql.gz          # destructive
```

> ⚠ **Without `--test`, destructive** — replaces all current data, on every node.

`--test` restores into a temporary database, prints its row counts, then
deletes it. Without `--test`:
1. Shows a red warning box with the name of the dump
2. Asks for the explicit confirmation `yes` (any other input cancels)
3. Takes a safety backup in `backups/pre-restore/` — stops if it fails
4. Stops the `app` container of this node
5. Drops (closing remaining connections) and recreates the `dashboard` database on the primary
6. Restores the dump in a single transaction (all or nothing)
7. Restarts the `app` container and waits for `/readyz`

See [Restore from a backup](#restore-from-a-backup) for the steps on the other nodes.

---

### `ops/scan.sh` — CVE scan

**When to use it:** before going to production, or periodically to watch for new
CVEs.

```bash
ops/scan.sh                 # scan + report, returns 0 even if CVEs are found
ops/scan.sh --fail-on-high  # returns 1 on HIGH/CRITICAL (used by update.sh)
# In both cases: returns 2 if the scan is incomplete
```

What the script does:
1. Installs **Trivy** if missing (official script, into `/usr/local/bin` if
   writable, otherwise `~/.local/bin`)
2. Scans the 4 deployed Docker images (`crispy-portal`, `crispy-portal-patroni`,
   `haproxy`, `etcd`): references read from `docker-compose.yml`, exported with
   `sudo docker save`, then analysed with `trivy image --severity HIGH,CRITICAL`
3. Runs `npm audit --omit=dev` on `backend/` and `frontend/` (with the host's npm,
   otherwise in the Node image used to build the application)
4. Shows for each target: the number of CRITICAL/HIGH and the affected packages
5. Writes `settings.last_scan_at` and `settings.last_scan_result` to the database
   (JSON: totals, `nofix_critical` / `nofix_high` counters and details per
   component) → shown in the System panel with red badges if vulnerabilities
   exist. Vulnerabilities **with no published fix** appear in an orange box, with
   the affected components and packages. The vulnerability details table gives
   each identifier (CVE or GHSA), the component, the package, the affected version
   and the fixed version

> **Incomplete scan** (Trivy unavailable, image not accessible, `npm audit`
> failure): the script reports it, returns 2 and records nothing in the database.
> An incomplete scan does not mean "no vulnerability".

For a HIGH/CRITICAL CVE in an npm dependency:

> ⚠ **Check compatibility and test the build before any update.** A newer version
> of a package or image can break the application, especially across a major
> version change. Back up first (`ops/backup.sh`).

```bash
cd backend && npm update <package>
sudo docker compose build app       # check the build before deploying
```

---

### `ops/update.sh` — Safe update with automatic rollback

**When to use it:** to deploy a new version or update the base images.

```bash
ops/update.sh               # full pipeline with interactive confirmation
ops/update.sh --skip-scan   # skips the CVE scan (faster)
ops/update.sh --yes         # non-interactive (CI/CD), continues even with CVEs
```

Pipeline:
1. **`.env` validation** with `check-env.sh` — stops on error
2. **CVE scan** with `scan.sh --fail-on-high` — asks for confirmation on
   HIGH/CRITICAL
3. **Backup** into `backups/pre-update/` — stops if the backup fails
4. **Rollback tag**: the current image is tagged `crispy-portal:rollback`
5. **Build and deploy**: `docker compose up -d --build`
6. **Health check**: waits for `/readyz` → 200 for 5 minutes (60 attempts × 5 s)
   - If OK: smoke tests (`smoke.sh`); if they pass, rollback tag removed;
     if they fail, exit code 1 and the rollback command is printed (the tag is kept)
   - If not: **automatic rollback** to `crispy-portal:rollback`, then a check

> **In HA mode**, follow `DEPLOYMENT.md`, "Updating a cluster", instead.

---

### `ops/smoke.sh` — Smoke tests

**When to use it:** to check quickly that a freshly started stack answers
correctly. Called automatically by `update.sh`.

```bash
ops/smoke.sh                        # tests http://localhost
ops/smoke.sh http://10.0.1.12       # tests a specific host
```

Tests performed:
- `/healthz` → 200
- `/readyz` → 200 (confirms that the database is reachable)
- `/version` → 302 (redirect; 200 is also accepted)
- `/` → HTML served (login page), with no error code
- `/api/apps` without authentication → 401

Returns 0 if all tests pass, 1 otherwise.

---

### `ops/install.sh` — Installation assistant

```bash
ops/install.sh init               # node 1: questions, secrets, .env (+ cluster.env)
ops/install.sh join cluster.env   # nodes 2 and 3: creates their .env
ops/install.sh check              # pre-start checks
ops/install.sh start              # starts and follows the startup
ops/install.sh status             # state of each node
ops/install.sh vip [--print-only] # virtual IP (keepalived), after confirmation
ops/install.sh firewall [--remove] # reserve the cluster ports to the nodes
```

`check` verifies `.env`, Docker, the ports, the reachability of the other nodes,
the virtual IP and disk space, and reports data left by a previous installation. It
deletes and stops nothing. Details: `DEPLOYMENT.md`.

---

### `ops/install-cron.sh` — Schedule the automatic backup

**When to use it:** once, after installation, to automate daily backups.

```bash
sudo ops/install-cron.sh         # backup at 02:00 every night
sudo ops/install-cron.sh 03 30   # backup at 03:30
```

Installs an entry in **root**'s crontab (cron execution does not depend on the
docker group). Logs are in `backups/backup-cron.log`.

```bash
crontab -l | grep backup          # check the installed entry
crontab -l | grep -v 'ops/backup.sh' | crontab -   # uninstall
```

---

## References

| Need | File |
|------|------|
| Installation / deployment | `DEPLOYMENT.md` |
| SSO, tile and appearance configuration | `ADMINISTRATION.md` |
| Interactive diagnosis | `ops/doctor.sh` |
| Safe update | `ops/update.sh` |
| CVE scan | `ops/scan.sh` |
| Backup / restore | `ops/backup.sh` · `ops/restore.sh` |
| Administration access recovery | `ops/admin.sh` |
| `.env` validation | `ops/check-env.sh` |
