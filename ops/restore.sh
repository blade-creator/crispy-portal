#!/bin/sh
# ops/restore.sh — Restore a PostgreSQL dump made by ops/backup.sh.
#
# Usage:
#   ops/restore.sh --test <file.sql.gz>   Non-destructive check: restores the dump
#                                         into a temporary database, counts its
#                                         rows, then deletes it.
#   ops/restore.sh <file.sql.gz>          ⚠ DESTRUCTIVE: replaces all current data.
#
# Runs from any node: SQL goes to the primary through HAProxy, like the app's.
set -eu

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR"
. "$PROJECT_DIR/ops/lib-db.sh"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { printf "${GREEN}✅ %s${NC}\n" "$1"; }
err()  { printf "${RED}✘  %s${NC}\n" "$1"; exit 1; }
warn() { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
info() { printf "${CYAN}   %s${NC}\n" "$1"; }

usage() {
  echo "Usage: sudo sh ops/restore.sh [--test] <file.sql.gz>"
  echo ""
  echo "Available backups:"
  # shellcheck disable=SC2012  # names made by backup.sh: letters, digits, _ and -
  ls -1t backups/*.sql.gz backups/*/*.sql.gz 2>/dev/null | sed 's/^/  /' || echo "  (none)"
  exit 1
}

TEST=0
if [ "${1:-}" = "--test" ]; then TEST=1; shift; fi
DUMP_FILE="${1:-}"
[ -n "$DUMP_FILE" ] || usage
[ -f "$DUMP_FILE" ] || err "File not found: ${DUMP_FILE}"
gzip -t "$DUMP_FILE" 2>/dev/null || err "Not a valid .gz file (truncated or corrupted): ${DUMP_FILE}"

# Same names as ops/backup.sh (the database and its owner)
DB="dashboard"
DB_OWNER="dashboard"

echo "SELECT 1;" | db_super postgres >/dev/null 2>&1 \
  || err "Cannot reach the primary database — is the stack running? (sudo sh ops/doctor.sh)"

# load_dump DATABASE: restores the dump into an empty database, in a single
# transaction: on error nothing is kept. The last error lines are shown.
load_dump() {
  LOG=$(mktemp)
  if zcat "$DUMP_FILE" | db_super "$1" --single-transaction >/dev/null 2>"$LOG"; then
    rm -f "$LOG"; return 0
  fi
  tail -n 5 "$LOG" | sed 's/^/   /'; rm -f "$LOG"; return 1
}

# ── Test mode: restore into a throwaway database ─────────────────────────────
if [ "$TEST" -eq 1 ]; then
  TMP_DB="${DB}_restore_test"
  info "Test restore of $(basename "$DUMP_FILE") into temporary database ${TMP_DB}…"
  printf 'DROP DATABASE IF EXISTS "%s";\nCREATE DATABASE "%s" OWNER "%s";\n' "$TMP_DB" "$TMP_DB" "$DB_OWNER" \
    | db_super postgres >/dev/null || err "Cannot create ${TMP_DB}"
  if load_dump "$TMP_DB"; then
    ok "Dump restores without error"
    echo ""
    echo "Rows in the backup:"
    db_super "$TMP_DB" -At -F ' ' <<'SQL' | awk '{printf "  %-16s %s\n", $1, $2}'
SELECT 'apps', count(*) FROM apps UNION ALL
SELECT 'categories', count(*) FROM categories UNION ALL
SELECT 'settings', count(*) FROM settings UNION ALL
SELECT 'uploads', count(*) FROM uploads UNION ALL
SELECT 'audit_log', count(*) FROM audit_log;
SQL
    RESULT=0
  else
    warn "This dump does NOT restore — do not rely on it"
    RESULT=1
  fi
  printf 'DROP DATABASE IF EXISTS "%s";\n' "$TMP_DB" | db_super postgres >/dev/null \
    || warn "Could not delete ${TMP_DB} — delete it by hand"
  info "Temporary database deleted. Current data was not touched."
  exit "$RESULT"
fi

# ── Real restore ──────────────────────────────────────────────────────────────
echo ""
printf '%b\n' "${RED}╔══════════════════════════════════════════════════════╗${NC}"
printf '%b\n' "${RED}║   ⚠  RESTORE — DESTRUCTIVE OPERATION                ║${NC}"
printf "${RED}║   Database : %-38s ║${NC}\n" "$DB"
printf "${RED}║   Dump     : %-38s ║${NC}\n" "$(basename "$DUMP_FILE")"
printf '%b\n' "${RED}╚══════════════════════════════════════════════════════╝${NC}"
echo ""
warn "All current data in ${DB} will be REPLACED, on every node."
info "Cluster (recommended): stop the app on the OTHER nodes first — sudo docker compose stop app —"
info "otherwise their users get errors for the few seconds of the restore."
info "Tip: check the dump first with  sudo sh ops/restore.sh --test ${DUMP_FILE}"
echo ""
printf "Confirm restore? [yes/NO]: "
read -r CONFIRM
[ "$CONFIRM" = "yes" ] || { echo "Cancelled."; exit 0; }

info "Safety backup of the current data…"
sh ops/backup.sh backups/pre-restore 999 \
  || err "Safety backup failed — restore cancelled, nothing was changed"
# shellcheck disable=SC2012  # names made by backup.sh: letters, digits, _ and -
SAFETY=$(ls -1t backups/pre-restore/*.sql.gz | head -1)
ok "Safety backup: ${SAFETY}"

info "Stopping the app on this node…"
sudo docker compose stop app >/dev/null 2>&1 || true

info "Recreating database ${DB}…"
# WITH (FORCE) closes the connections still open (apps of other nodes)
printf 'DROP DATABASE IF EXISTS "%s" WITH (FORCE);\nCREATE DATABASE "%s" OWNER "%s";\n' "$DB" "$DB" "$DB_OWNER" \
  | db_super postgres >/dev/null || err "Could not recreate ${DB} — the app is stopped; restart it: sudo docker compose start app"

info "Restoring $(basename "$DUMP_FILE")…"
if load_dump "$DB"; then
  ok "Data restored"
else
  err "Restore FAILED — the database is empty. Restore the safety backup: sudo sh ops/restore.sh ${SAFETY}"
fi

info "Restarting the app…"
sudo docker compose start app >/dev/null
READY=0
for _ in $(seq 1 24); do
  curl -s --max-time 5 "http://localhost/readyz" 2>/dev/null | grep -q '"ok":true' && { READY=1; break; }
  sleep 5
done
if [ "$READY" -eq 1 ]; then ok "App operational after restore"
else warn "App not responding yet — check: sudo docker compose logs app"; fi

echo ""
ok "Restore complete from: ${DUMP_FILE}"
info "If you stopped the app on other nodes: sudo docker compose start app on each of them."
