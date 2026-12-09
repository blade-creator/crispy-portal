#!/bin/sh
# ops/backup.sh — PostgreSQL backup via Patroni primary.
# Usage: ops/backup.sh [destination directory] [retention days]
# Defaults: ./backups / 30 days
# Returns 0 on success, 1 on error.
set -eu
# Dumps contain the whole database (sessions, encrypted secrets): owner only
umask 077

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR"
. "$PROJECT_DIR/ops/lib-db.sh"

case "${1:-}" in
  -*) echo "sudo sh ops/backup.sh takes no option: sudo sh ops/backup.sh [directory] [retention days]"
      echo "To check a backup: sudo sh ops/restore.sh --test <file.sql.gz>"
      exit 1 ;;
esac

BACKUP_DIR="${1:-${PROJECT_DIR}/backups}"
RETENTION_DAYS="${2:-30}"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}✅ %s${NC}\n" "$1"; }
err()     { printf "${RED}✘  %s${NC}\n" "$1"; exit 1; }
info()    { printf "${CYAN}   %s${NC}\n" "$1"; }

# DB credentials — hardcoded defaults (do not source .env: ". .env" searches PATH
# and silently kills the script, and the shell would interpret the values)
DB="dashboard"
PGUSER="postgres"
TIMESTAMP=$(date -u +%Y%m%d_%H%M%S)
FILENAME="backup_${DB}_${TIMESTAMP}.sql.gz"

echo ""
echo "=== Crispy Portal Backup === $(date '+%Y-%m-%d %H:%M:%S') ==="
echo ""

# ── Check that Patroni is reachable ──────────────────────────────────────────
if ! sudo docker compose exec -T patroni psql -U "$PGUSER" -c 'SELECT 1' >/dev/null 2>&1; then
  err "Patroni unreachable — is the stack running?"
fi

# ── Create backup directory ───────────────────────────────────────────────────
mkdir -p "$BACKUP_DIR"
info "Directory : ${BACKUP_DIR}"
info "Database  : ${DB} (superuser, read from the leader through HAProxy)"

# ── Dump + compress ───────────────────────────────────────────────────────────
info "Dumping…"
# The status of a pipeline is that of its last command (gzip): keep pg_dump's own
STATUS_FILE=$(mktemp)
{
  rc=0
  # Through HAProxy, so from the leader whatever node this runs on: a replica
  # can be slightly behind, its copy could miss the last writes
  sudo docker compose exec -T -e PGDATABASE="$DB" patroni sh -c '
    PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" PGCONNECT_TIMEOUT=10 exec pg_dump \
      -h haproxy -p 5432 -U "${PATRONI_SUPERUSER_USERNAME:-postgres}" --no-password -F p' 2>/dev/null || rc=$?
  echo "$rc" > "$STATUS_FILE"
} | gzip > "${BACKUP_DIR}/${FILENAME}" || echo 1 > "$STATUS_FILE"
DUMP_STATUS=$(cat "$STATUS_FILE"); rm -f "$STATUS_FILE"
if [ "$DUMP_STATUS" = "0" ]; then
  SIZE=$(du -h "${BACKUP_DIR}/${FILENAME}" | cut -f1)
  ok "Dump complete: ${FILENAME} (${SIZE})"
else
  rm -f "${BACKUP_DIR}/${FILENAME}"
  err "pg_dump failed — check Patroni logs: sudo docker compose logs patroni"
fi

# ── Write backup marker (read by ops/doctor.sh and the System panel) ─────────
# The database is shared by the nodes: also record which one holds the file
BACKUP_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
NODE=$(sed -n 's/^NODE_NAME=//p' .env 2>/dev/null | head -n 1 | tr -cd 'A-Za-z0-9._-')
[ -n "$NODE" ] || NODE=$(hostname)
case "$BACKUP_DIR" in
  /*) FILE_PATH="${BACKUP_DIR}/${FILENAME}" ;;
  *)  FILE_PATH="${PROJECT_DIR}/${BACKUP_DIR}/${FILENAME}" ;;
esac
sql_text() { printf '%s' "$1" | sed "s/'/''/g"; }
SQL="INSERT INTO settings(key,value) VALUES
  ('last_backup_at','${BACKUP_DATE}'),
  ('last_backup_node','$(sql_text "$NODE")'),
  ('last_backup_file','$(sql_text "$FILE_PATH")')
  ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value"
printf '%s;\n' "$SQL" | db_write \
  && ok "Backup recorded: ${BACKUP_DATE} on ${NODE}" \
  || printf '%b\n' "   ${YELLOW}⚠  Marker not saved (see the message above: is there a primary?)${NC}"

# ── Retention: delete old backups ─────────────────────────────────────────────
DELETED=$(find "$BACKUP_DIR" -name "backup_${DB}_*.sql.gz" -mtime "+${RETENTION_DAYS}" -print 2>/dev/null | wc -l | tr -d ' ')
if [ "$DELETED" -gt 0 ]; then
  find "$BACKUP_DIR" -name "backup_${DB}_*.sql.gz" -mtime "+${RETENTION_DAYS}" -delete
  info "${DELETED} file(s) deleted (retention: ${RETENTION_DAYS} days)"
fi

# ── List available backups ────────────────────────────────────────────────────
echo ""
echo "Available backups:"
# shellcheck disable=SC2012  # names made by this script: letters, digits, _ and -
ls -lh "${BACKUP_DIR}/backup_${DB}_"*.sql.gz 2>/dev/null | awk '{print "  " $NF " (" $5 ")"}'

echo ""
ok "Backup complete: ${BACKUP_DIR}/${FILENAME}"
echo ""
echo "To restore: sudo sh ops/restore.sh ${BACKUP_DIR}/${FILENAME}"
