#!/bin/sh
# ops/install-cron.sh — Schedule the automatic daily backup (host cron).
# Usage: sudo ops/install-cron.sh [hour] [minute] (default: 02:00)
# Installs a cron entry for root.
set -eu

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
HOUR="${1:-02}"
MINUTE="${2:-00}"
# The values go into the crontab line: plain numbers only, in range
case "$HOUR" in ''|*[!0-9]*) echo "Hour must be a number from 0 to 23: $HOUR" >&2; exit 1 ;; esac
case "$MINUTE" in ''|*[!0-9]*) echo "Minute must be a number from 0 to 59: $MINUTE" >&2; exit 1 ;; esac
[ "${#HOUR}" -le 2 ] && [ "$HOUR" -le 23 ] || { echo "Hour must be a number from 0 to 23: $HOUR" >&2; exit 1; }
[ "${#MINUTE}" -le 2 ] && [ "$MINUTE" -le 59 ] || { echo "Minute must be a number from 0 to 59: $MINUTE" >&2; exit 1; }
LOG_FILE="${PROJECT_DIR}/backups/backup-cron.log"

GREEN='\033[0;32m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { printf "${GREEN}✅ %s${NC}\n" "$1"; }
info() { printf "${CYAN}   %s${NC}\n" "$1"; }

CRON_LINE="${MINUTE} ${HOUR} * * * cd ${PROJECT_DIR} && sh ops/backup.sh >> ${LOG_FILE} 2>&1"

echo ""
echo "=== Installing automatic backup ==="
echo ""
info "Project directory : ${PROJECT_DIR}"
info "Schedule          : ${HOUR}:${MINUTE} every night"
info "Log file          : ${LOG_FILE}"
info "Retention         : 30 days (configurable in ops/backup.sh)"
echo ""

# Create backups directory
mkdir -p "${PROJECT_DIR}/backups"

# Install in root crontab (avoids needing the docker group)
(crontab -l 2>/dev/null | grep -v "ops/backup.sh"; echo "$CRON_LINE") | crontab -

ok "Cron entry installed:"
info "$CRON_LINE"
echo ""
echo "To verify:"
echo "  crontab -l | grep backup"
echo ""
echo "To test manually:"
echo "  sudo sh ${PROJECT_DIR}/ops/backup.sh"
echo ""
echo "To uninstall:"
echo "  crontab -l | grep -v 'ops/backup.sh' | crontab -"
