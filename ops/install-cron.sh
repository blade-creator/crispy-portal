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
# shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
[ "${#HOUR}" -le 2 ] && [ "$HOUR" -le 23 ] || { echo "Hour must be a number from 0 to 23: $HOUR" >&2; exit 1; }
# shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
[ "${#MINUTE}" -le 2 ] && [ "$MINUTE" -le 59 ] || { echo "Minute must be a number from 0 to 59: $MINUTE" >&2; exit 1; }
LOG_FILE="${PROJECT_DIR}/backups/backup-cron.log"

GREEN='\033[0;32m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { printf "${GREEN}✅ %s${NC}\n" "$1"; }
info() { printf "${CYAN}   %s${NC}\n" "$1"; }

# umask 077 before the redirection: the log is created readable by root only,
# like the backups (ops/doctor.sh checks it)
CRON_LINE="${MINUTE} ${HOUR} * * * cd ${PROJECT_DIR} && umask 077 && sh ops/backup.sh >> ${LOG_FILE} 2>&1"

# The backup runs as root every night: refuse a folder that another account
# could change (its files, or a parent folder it could rename)
. "$PROJECT_DIR/ops/lib-perms.sh"
if [ -n "$(find "$PROJECT_DIR" -type l -print 2>/dev/null | head -n 1)" ]; then
  # The release has no link: one left by another account could lead root's
  # mkdir, touch and chmod below to a system file
  echo "Symbolic links in ${PROJECT_DIR} (the release has none): remove them first:" >&2
  find "$PROJECT_DIR" -type l -print >&2
  exit 1
fi
if [ -n "$(find "$PROJECT_DIR" ! -user 0 -print 2>/dev/null | head -n 1)" ] \
   || [ -n "$(find "$PROJECT_DIR" \( -type f -o -type d \) -perm /022 -print 2>/dev/null | head -n 1)" ]; then
  echo "Some files of ${PROJECT_DIR} do not belong to root or can be changed by other accounts." >&2
  echo "Fix first:  sudo chown -R root:root ${PROJECT_DIR} && sudo chmod -R go-w ${PROJECT_DIR}" >&2
  exit 1
fi
if BAD=$(unsafe_folder "$(dirname "$PROJECT_DIR")"); then
  echo "${BAD} can be changed by another account than root: it could then run commands as root through the nightly backup." >&2
  echo "Move the installation under a folder of root first (docs/updating.md, Moving the installation to a safe folder)." >&2
  exit 1
fi

echo ""
echo "=== Installing automatic backup ==="
echo ""
info "Project directory : ${PROJECT_DIR}"
info "Schedule          : ${HOUR}:${MINUTE} every night"
info "Log file          : ${LOG_FILE}"
info "Retention         : 30 days (configurable in ops/backup.sh)"
echo ""

# Create the backups directory and the log, readable by root only
(umask 077; mkdir -p "${PROJECT_DIR}/backups" && touch "$LOG_FILE")
chmod 700 "${PROJECT_DIR}/backups" && chmod 600 "$LOG_FILE"

# Install in root crontab (avoids needing the docker group)
(crontab -l 2>/dev/null | grep -v "ops/backup.sh"; echo "$CRON_LINE") | crontab -

ok "Cron entry installed:"
info "$CRON_LINE"
echo ""
echo "To verify:"
echo "  sudo crontab -l | grep backup"
echo ""
echo "To test manually:"
echo "  sudo sh ${PROJECT_DIR}/ops/backup.sh"
echo ""
echo "To uninstall:"
echo "  sudo crontab -l | grep -v 'ops/backup.sh' | sudo crontab -"
