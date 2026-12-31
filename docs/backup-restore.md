# Backup and restore

Three complementary ways to protect the portal:

| What | How | Contains | Use it for |
|---|---|---|---|
| **Database backup** | `ops/backup.sh` (manual or nightly) | Everything: tiles, settings, SSO, local accounts, audit, certificate, API tokens | Daily protection, before an update |
| **Configuration export** | **Backup** screen of the web interface | Tiles, categories, groups, appearance, SSO configuration, Syslog, audit retention | Copying a configuration to another installation |
| **Volume snapshot** | `docker run … tar` (below) | The whole PostgreSQL data folder | Disaster recovery |

## Contents

- [Database backup](#database-backup)
  - [Run a manual backup](#run-a-manual-backup)
  - [Schedule the automatic backup (daily at 2 a.m.)](#schedule-the-automatic-backup-daily-at-2-am)
  - [Check that a backup can be restored (no risk)](#check-that-a-backup-can-be-restored-no-risk)
  - [Restore from a backup](#restore-from-a-backup)
- [Configuration export](#configuration-export)
- [Volume snapshot](#volume-snapshot)

---

## Database backup

### Run a manual backup

```bash
sudo sh ops/backup.sh
# Backups are stored in ./backups/ — kept 30 days by default
```

Options and details: [`ops/backup.sh`](scripts.md#opsbackupsh--database-backup).

### Schedule the automatic backup (daily at 2 a.m.)

```bash
sudo sh ops/install-cron.sh
# Logs: ./backups/backup-cron.log
```

In a cluster, one node is enough: the dump is always read from the leader
(through HAProxy, like the application), whatever node runs it, and the file
stays on the node that made it. The
**System** screen and `ops/doctor.sh` show the date of the last backup and the
node that holds the file.

### Check that a backup can be restored (no risk)

```bash
sudo sh ops/restore.sh --test backups/backup_dashboard_YYYYMMDD_HHMMSS.sql.gz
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
   sudo sh ops/restore.sh backups/backup_dashboard_YYYYMMDD_HHMMSS.sql.gz
   ```
   Type `yes` to confirm. The script takes a safety backup first (in
   `backups/pre-restore/`) and stops if it fails. The restore runs in a single
   transaction: if the dump is broken, the database is left empty and the script
   prints the command that puts the safety backup back.
3. If you stopped them: `sudo docker compose start app` on the other nodes

> Users are logged out if the dump is older than their session.

Details: [`ops/restore.sh`](scripts.md#opsrestoresh--restore-from-a-backup).

## Configuration export

**Backup** screen of the interface: produces a `.json.enc` file encrypted with
`APP_SECRET_KEY` (tiles, categories, groups, appearance, SSO configuration,
Syslog, audit retention, time limit of the administrators' session, lock policy
of the local accounts). Restoring it requires **the same `APP_SECRET_KEY`**. It
contains neither the local accounts, nor the audit log, nor the HTTPS
certificate, nor the API tokens, nor the files of the
[file tiles](administration.md#file-tiles): only the database backup above saves
those files. See [Administration — Backup](administration.md#backup).

## Volume snapshot

A full copy of the PostgreSQL volume, for disaster recovery. PostgreSQL must be
**stopped** during the copy: copying the files of a running database produces an
archive that may be unusable.

- **1 node**: the portal is unavailable during the copy.
- **3 nodes**: run the procedure on a **replica**, never on the primary (stopping
  it would trigger a failover). To identify it:
  `sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list`

> **Check the volume name first** with `sudo docker volume ls`. The Compose
> project name is `crispy`, whatever the folder name, so the volume is called
> `crispy_pg_data`. An older installation whose `.env` contains
> `COMPOSE_PROJECT_NAME` has volumes named `<COMPOSE_PROJECT_NAME>_pg_data`: in
> that case, replace `crispy_pg_data` below. With a name that does not exist,
> Docker creates an empty volume and the archive contains no data, without any
> error message.

From the project folder:

```bash
sudo mkdir -p backups
sudo docker compose stop -t 120 patroni      # clean PostgreSQL shutdown
sudo docker run --rm -v crispy_pg_data:/data:ro -v "$(pwd)/backups":/backup alpine \
  tar czf /backup/pg-backup-$(date +%F).tar.gz -C /data .
sudo docker compose start patroni            # run this even if the copy failed
```

The archive contains the whole database: protect it like the `.env` file. For a
backup without interruption, use `ops/backup.sh`.
