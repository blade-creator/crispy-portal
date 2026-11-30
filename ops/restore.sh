#!/bin/sh
# ops/restore.sh — Restore a PostgreSQL dump into the dashboard database.
# Usage: ops/restore.sh <file.sql.gz>
# ⚠ DESTRUCTIVE: overwrites all current data in the database.
set -eu

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { printf "${GREEN}✅ %s${NC}\n" "$1"; }
err()  { printf "${RED}✘  %s${NC}\n" "$1"; exit 1; }
warn() { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
info() { printf "${CYAN}   %s${NC}\n" "$1"; }

DUMP_FILE="${1:-}"

if [ -z "$DUMP_FILE" ]; then
  echo "Usage: ops/restore.sh <file.sql.gz>"
  echo ""
  echo "Available backups:"
  ls -lh backups/*.sql.gz 2>/dev/null | awk '{print "  " $NF}' || echo "  (none)"
  exit 1
fi

[ -f "$DUMP_FILE" ] || err "File not found: ${DUMP_FILE}"

# DB credentials — hardcoded defaults (see backup.sh for why .env is not sourced)
DB="dashboard"
PGUSER="postgres"
DB_OWNER="dashboard"

echo ""
printf "${RED}╔══════════════════════════════════════════════════════╗${NC}\n"
printf "${RED}║   ⚠  RESTORE — DESTRUCTIVE OPERATION                ║${NC}\n"
printf "${RED}║   Database : %-38s ║${NC}\n" "$DB"
printf "${RED}║   Dump     : %-38s ║${NC}\n" "$(basename "$DUMP_FILE")"
printf "${RED}╚══════════════════════════════════════════════════════╝${NC}\n"
echo ""
warn "This operation will OVERWRITE all current data in the ${DB} database."
warn "An automatic safety backup will be taken before proceeding."
echo ""
printf "Confirm restore? [yes/NO]: "
read -r CONFIRM
[ "$CONFIRM" = "yes" ] || { echo "Cancelled."; exit 0; }

# ── Automatic safety backup ───────────────────────────────────────────────────
echo ""
info "Safety backup before restore…"
sh ops/backup.sh backups/pre-restore 999 || warn "Safety backup failed — continue anyway?"

# ── Stop app to free DB connections ──────────────────────────────────────────
info "Stopping app container to release connections…"
sudo docker compose stop app 2>/dev/null || true

# ── Drop and recreate database ────────────────────────────────────────────────
info "Recreating database ${DB}…"
sudo docker compose exec -T patroni psql -U "$PGUSER" -d postgres << SQL
  SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB}' AND pid <> pg_backend_pid();
  DROP DATABASE IF EXISTS "${DB}";
  CREATE DATABASE "${DB}" OWNER "${DB_OWNER}";
SQL
ok "Database ${DB} recreated"

# ── Restore dump ──────────────────────────────────────────────────────────────
info "Restoring dump: $(basename "$DUMP_FILE")…"
if zcat "$DUMP_FILE" | sudo docker compose exec -T patroni psql -U "$PGUSER" -d "$DB" >/dev/null 2>&1; then
  ok "Restore complete"
else
  err "Restore failed — database may be in an inconsistent state. Safety dump in backups/pre-restore/"
fi

# ── Restart app ───────────────────────────────────────────────────────────────
info "Restarting app…"
sudo docker compose start app

# ── Quick health check ────────────────────────────────────────────────────────
sleep 5
READYZ=$(curl -s --max-time 10 "http://localhost/readyz" 2>/dev/null)
echo "$READYZ" | grep -q '"ok":true' && ok "App operational after restore" \
  || warn "App not responding yet — check: sudo docker compose logs app"

echo ""
ok "Restore complete from: ${DUMP_FILE}"
