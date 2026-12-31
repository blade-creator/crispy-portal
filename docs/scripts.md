# `ops/` script reference

All scripts are run from the project root directory (where `docker-compose.yml`
is), with `sudo sh ops/<script>.sh` (see
[Commands are run with sudo](README.md#commands-are-run-with-sudo)). They print
coloured output with ✅ / ✘ and return 0 (OK) or 1 (error).

| Script | In one line | Typical use |
|---|---|---|
| [`install.sh`](#installsh--install-or-update-with-one-command) (at the root) | Downloads, checks and installs or updates a release | `curl … \| sudo sh`, new version |
| [`install.sh`](#opsinstallsh--installation-assistant) | Installation assistant: `.env`, start, status, virtual IP, firewall | Installation, checking a node |
| [`check-env.sh`](#opscheck-envsh--env-file-validation) | Checks a `.env` file without starting anything | After editing `.env` |
| [`doctor.sh`](#opsdoctorsh--full-diagnosis) | Full diagnosis with the command to run for each problem | "It does not work" |
| [`smoke.sh`](#opssmokesh--smoke-tests) | Quick test that the portal answers | After a start or an update |
| [`admin.sh`](#opsadminsh--recover-the-access-to-the-administration) | Unlock or reset a local administrator, turn off the HTTPS redirect | Nobody can sign in any more |
| [`backup.sh`](#opsbackupsh--database-backup) | Database backup | Before a change, every night |
| [`install-cron.sh`](#opsinstall-cronsh--schedule-the-automatic-backup) | Schedules the nightly backup | Once, after installation |
| [`restore.sh`](#opsrestoresh--restore-from-a-backup) | Checks (`--test`) or restores a backup | Monthly check, data loss |
| [`scan.sh`](#opsscansh--cve-scan) | Vulnerability scan of the images and dependencies | Before production, regularly |
| [`update.sh`](#opsupdatesh--safe-update-with-automatic-rollback) | Update with backup and automatic rollback (standalone only) | New version |

`ops/lib-db.sh`, `ops/lib-perms.sh` and `ops/lib-cpu.sh` are not run directly:
they are shared by the other scripts (database access, folder permissions,
processor check).

`doctor.sh` and `scan.sh` need `python3` on the server (`sudo apt-get install
python3` on a minimal Debian). Without it, `doctor.sh` shows running containers as
"not started".

---

## `install.sh` — Install or update with one command

At the root of the project, and published with each release:

```bash
curl -fsSL https://crispyportal.com/install.sh | sudo sh                        # install or update
curl -fsSL https://crispyportal.com/install.sh | sudo sh -s -- --version 1.13.0 # a given version
sudo sh install.sh --help                                                      # the options
```

- Finds the installation (`--dir`, then `/etc/crispy-portal.conf`, then the
  current folder), or installs into `/opt/crispy-portal/crispy`.
- Downloads over HTTPS only, refuses an archive that does not match its sha256
  fingerprint, keeps it next to the folder.
- Before changing anything, checks that Docker has the free space to build the
  images (size of the current images + 500 MB, 3 GB on a new installation).
- New installation: runs `ops/install.sh init` or `join`, `start`, then `vip`
  and `firewall` for a cluster.
- Update: restore point `before-update-<old>-to-<new>.tar.gz` and images tagged
  `:previous`, then `ops/update.sh` (standalone) or the node-by-node procedure
  (cluster). A `.crispy-update` file marks an update that did not finish: the
  next run resumes it.

Details: [Installation with one command](install-standalone.md#installation-with-one-command-recommended)
and [Updating with one command](updating.md#updating-with-one-command-recommended).

---

## `ops/install.sh` — Installation assistant

```bash
sudo sh ops/install.sh init               # node 1: questions, secrets, .env (+ cluster.env)
sudo sh ops/install.sh join ~/cluster.env # nodes 2 and 3: creates their .env
sudo sh ops/install.sh check              # pre-start checks
sudo sh ops/install.sh start              # starts and follows the startup
sudo sh ops/install.sh status             # state of each node
sudo sh ops/install.sh vip [--print-only] # virtual IP (keepalived), after confirmation
sudo sh ops/install.sh firewall [--remove|--yes] # reserve the cluster ports to the nodes
```

- `init` asks for the number of nodes, the names, the addresses, the
  administrator account and the entry point, generates the secrets and writes
  `.env` (and `cluster.env` for the other nodes).
- `join` writes the `.env` of node 2 or 3 from `cluster.env`, recognising the
  node by its address.
- `check` verifies `.env`, Docker, the ports, the reachability of the other nodes,
  the virtual IP and disk space, and reports data left by a previous installation.
  It deletes and stops nothing.
- `start` runs `check`, starts the stack, then shows what is still missing for
  each node. `Ctrl-C` stops the display, not the portal.
- `status` shows the same state at any time. Just after a restart, wait a little
  and run it again.
- `vip` and `firewall`: see [Virtual IP](install-cluster.md#virtual-ip-keepalived)
  and [Firewall](install-cluster.md#firewall-for-the-cluster-ports).

---

## `ops/check-env.sh` — `.env` file validation

**When to use it:** before the first `docker compose up`, or after any change to
`.env`.

```bash
sudo sh ops/check-env.sh                  # checks .env in the current directory
sudo sh ops/check-env.sh /path/to/.env    # checks a specific file
```

Checks performed:
- Malformed lines (neither a `#` comment nor `KEY=value`)
- Invisible characters in a value (a Backspace or an arrow key that was stored)
- Duplicate keys
- Placeholder values left unchanged (`CHANGE_ME`, `your-secret`…)
- `SESSION_SECRET` and `APP_SECRET_KEY`: present, ≥ 32 characters, different from
  each other
- `ADMIN_BOOTSTRAP_EMAIL` and `APP_BASE_URL`, when set: valid format
- `NODE_IP`, `NODE_NAME`, `ETCD_INITIAL_CLUSTER`, `PATRONI_ETCD3_HOSTS`: present
- Postgres passwords: present; a warning below 12 characters. The application and
  replication ones must not hold the characters that break the configuration
  (space, quotes, `/`, `#`, `%`…)
- Names and addresses of the nodes: the same in `NODE_*`, `NODEx_*`,
  `ETCD_INITIAL_CLUSTER` and `PATRONI_ETCD3_HOSTS`

Returns 0 even with warnings, 1 if there are blocking errors.

---

## `ops/doctor.sh` — Full diagnosis

**When to use it:** the first thing to do when facing an unknown problem.

```bash
sudo sh ops/doctor.sh
```

Checks, in order:
1. System prerequisites (Docker, Docker Compose v2, [processor](requirements.md#processor))
2. Validity of `.env` (calls `check-env.sh`)
3. Permissions: the folder and its files belong to root and only root can
   change them, so do the parent folders; `.env`, its copies and the backups
   are readable by root only, `cluster.env` was deleted, and the folder holds
   no symbolic link
   (the scripts run as root: see
   [Commands are run with sudo](README.md#commands-are-run-with-sudo))
4. State of each container (`etcd`, `patroni`, `haproxy`, `app`)
5. etcd cluster: healthy endpoint, number of members
6. Patroni cluster: presence of a Leader, replicas
7. `dashboard` database present
8. Application endpoints `/healthz` and `/readyz`, version, and the
   `APP_BASE_URL` in use compared with `.env` (error when the container was not
   recreated after a change)
9. Disk space (warning at 75%, critical at 90%), for the project folder and for
   Docker's folder; size of the database volume; for each container, the path
   and the size of its log files, with a warning when a container still has no
   size limit (created before 1.14.0: the limit applies once it is recreated)
10. Certificate presented on port 443 (warning < 30 days, error when expired
    or when HTTPS does not answer), and the automatic certificate when it is on
    (error when it waits for a DNS record or failed)
11. Last recorded backup: date, node that holds the file, and its path. The same
    answer is given on every node (the information is stored in the database)

In a cluster, a **Cluster network** section also checks what runs on the server
itself, outside Docker:
- the firewall (`sudo sh ops/install.sh firewall`): a warning when it is missing, since
  etcd (no password), Patroni and PostgreSQL are then reachable from the whole
  network;
- when the virtual IP is managed on the nodes (`VIP_IP` in `.env`): keepalived
  installed and running, which node holds the virtual IP, and that **a single
  node** holds it (two holders make the portal answer only part of the time;
  it then names each machine that answered: this node, another node, or a
  device that is not a node). This last check needs `arping` (package `iputils-arping`); without it the
  script says how to install it.

Prints a summary box (`N error(s) · N warning(s)`) at the end. Returns 1 if at
least one error is detected.

---

## `ops/smoke.sh` — Smoke tests

**When to use it:** to check quickly that a freshly started stack answers
correctly. Called automatically by `update.sh` and by the continuous integration.

```bash
sudo sh ops/smoke.sh                        # tests http://localhost
sudo sh ops/smoke.sh http://192.168.1.11    # tests a specific host
```

Tests performed:
- `/healthz` → 200
- `/readyz` → 200 (confirms that the database is reachable)
- `/version` → 302 (redirect; 200 is also accepted)
- `/` → HTML served (login page), with no error code
- `/api/apps` without authentication → 401

Returns 0 if all tests pass, 1 otherwise.

---

## `ops/admin.sh` — Recover the access to the administration

**When to use it:** nobody can sign in to the administration (lost phone,
forgotten password, locked account, HTTPS redirect that locks everyone out).

```bash
sudo sh ops/admin.sh list                        # accounts, verification, locks
sudo sh ops/admin.sh unlock admin@example.com    # after too many failed attempts
sudo sh ops/admin.sh reset-otp admin@example.com # new QR code at next sign-in
sudo sh ops/admin.sh reset-password admin@example.com   # prints a temporary password
sudo sh ops/admin.sh https-redirect off          # HTTP again (redirect and HSTS off)
```

Runs from any node and is recorded in the audit log (user `server-cli`).

---

## `ops/backup.sh` — Database backup

**When to use it:** manually before a risky operation, or scheduled through
`install-cron.sh`.

```bash
sudo sh ops/backup.sh                        # dump into ./backups/, kept 30 days
sudo sh ops/backup.sh /mnt/nas/backups 60    # custom destination and retention
```

What the script does:
1. Checks that the `patroni` container is reachable
2. Creates the destination directory if missing
3. Runs `pg_dump` in the `patroni` container, connected to the leader through
   HAProxy (a replica can be a little behind), and compresses to `.sql.gz`
4. Deletes backups older than the configured retention
5. Writes the date, node name and file path to the database
   (`settings.last_backup_at`, `last_backup_node`, `last_backup_file`) → shown by
   `ops/doctor.sh`, and the date in the **System** screen

Name of the produced file: `backup_dashboard_YYYYMMDD_HHMMSS.sql.gz`, with the
date and time in UTC (a backup made at 02:00 in Paris in winter is named `…_010000`).

> **Note:** the script uses `DB=dashboard` directly without
> loading `.env`. Reason: in `sh`, `. .env` looks for the file in the `PATH` and
> not in the current folder, which stops the script; in addition, the shell would
> interpret the values in the file.

---

## `ops/install-cron.sh` — Schedule the automatic backup

**When to use it:** once, after installation, to automate daily backups.

```bash
sudo sh ops/install-cron.sh         # backup at 02:00 every night
sudo sh ops/install-cron.sh 03 30   # backup at 03:30
```

Installs an entry in **root**'s crontab (cron execution does not depend on the
docker group). Since the backup then runs as root, it refuses a folder whose
files, or a parent folder, another account can change (see
[Moving the installation to a safe folder](updating.md#moving-the-installation-to-a-safe-folder)).
Logs are in `backups/backup-cron.log`.

```bash
sudo crontab -l | grep backup          # check the installed entry
sudo crontab -l | grep -v 'ops/backup.sh' | sudo crontab -   # uninstall
```

---

## `ops/restore.sh` — Restore from a backup

**When to use it:** after data loss (restore), or to check a backup (`--test`).

```bash
sudo sh ops/restore.sh --test backups/backup_dashboard_20261128_020000.sql.gz   # no risk
sudo sh ops/restore.sh backups/backup_dashboard_20261128_020000.sql.gz          # destructive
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

See [Restore from a backup](backup-restore.md#restore-from-a-backup) for the steps
on the other nodes.

---

## `ops/scan.sh` — CVE scan

**When to use it:** before going to production, or periodically to watch for new
CVEs. In a cluster, on **one node that does not hold the virtual IP**: the scan
takes the processor for minutes, and its result is shared by all nodes. On the
node that holds it, the script warns and asks for confirmation.

```bash
sudo sh ops/scan.sh                 # scan + report, returns 0 even if CVEs are found
sudo sh ops/scan.sh --fail-on-high  # returns 1 on HIGH/CRITICAL (used by update.sh)
# In both cases: returns 2 if the scan is incomplete
```

What the script does:
1. Installs **Trivy** if missing: a fixed release (set in the script), whose
   fingerprint is checked before use, into `/usr/local/bin` if writable,
   otherwise `~/.local/bin`. A download that does not match is refused
2. Scans the 4 deployed Docker images (`crispy-portal`, `crispy-portal-patroni`,
   `haproxy`, `etcd`): references read from `docker-compose.yml`, exported with
   `sudo docker save`, then analysed with `trivy image --severity HIGH,CRITICAL
   --scanners vuln`, at the lowest processor and disk priority. What Trivy
   extracted is deleted at the end (`trivy clean --scan-cache`); its
   vulnerability database (about 2 GB) is kept for the next scan
3. Runs `npm audit --omit=dev` on `backend/` and `frontend/` (with the host's npm,
   otherwise in the Node image used to build the application)
4. Shows for each target: the number of CRITICAL/HIGH and the affected packages
5. Writes `settings.last_scan_at` and `settings.last_scan_result` to the database
   (JSON: totals, `nofix_critical` / `nofix_high` counters and details per
   component) → shown in the **System** screen. Vulnerabilities **with no
   published fix** appear in an orange box, with the affected components and
   packages. The vulnerability details table gives each identifier (CVE or
   GHSA), the component, the package, the affected version and the fixed version

> **Incomplete scan** (Trivy unavailable, image not accessible, `npm audit`
> failure): the script reports it, returns 2 and records nothing in the database.
> An incomplete scan does not mean "no vulnerability".

What to do about a result: [Security alerts](updating.md#security-alerts-cve).

---

## `ops/update.sh` — Safe update with automatic rollback

**When to use it:** to deploy a new version or update the base images, on a
**standalone** installation. In a cluster it refuses to run: follow
[Updating a cluster](updating.md#updating-a-cluster).

```bash
sudo sh ops/update.sh               # full pipeline with interactive confirmation
sudo sh ops/update.sh --skip-scan   # skips the CVE scan (faster)
sudo sh ops/update.sh --yes         # non-interactive (CI/CD), continues even with CVEs
```

Pipeline:
1. **`.env` validation** with `check-env.sh` — stops on error
2. **Backup** into `backups/pre-update/` — stops if the backup fails
3. **Rollback tags**: the current images are tagged `crispy-portal:rollback` and
   `crispy-portal-patroni:rollback`
4. **Build**: `docker compose build` — the running version keeps answering
5. **CVE scan of the new images** with `scan.sh --fail-on-high` — asks for
   confirmation on HIGH/CRITICAL. Answering no puts the previous images back:
   nothing was started, the running version is unchanged
6. **Deploy**: `docker compose up -d`
7. **Health check**: waits for `/readyz` → 200 for 5 minutes (60 attempts × 5 s)
   - If OK: smoke tests (`smoke.sh`); if they pass, rollback tag removed;
     if they fail, exit code 1 and the rollback command is printed (the tag is kept)
   - If not, or if `docker compose up` fails: **automatic rollback** of both
     images (`crispy-portal` and `crispy-portal-patroni`), then a check

> **In HA mode**, follow [Updating a cluster](updating.md#updating-a-cluster)
> instead.
