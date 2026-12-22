#!/bin/sh
# ops/update.sh — Safe update of Crispy Portal with automatic rollback.
# Flow: check-env → backup → build → CVE scan of the new images → up →
#       wait for readyz → rollback if KO
# The scan runs after the build, on the images about to be started: scanning
# before would only describe the version being replaced. The old containers keep
# running during the build and the scan; cancelling at the scan changes nothing.
# Standalone only. For a cluster, follow docs/updating.md (one node at a time,
# replicas first, leader last).
# Usage: ops/update.sh [--skip-scan] [--yes]
set -u

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR" || exit 1
. "$PROJECT_DIR/ops/lib-cpu.sh"

SKIP_SCAN=0; AUTO_YES=0
for arg in "$@"; do
  [ "$arg" = "--skip-scan" ] && SKIP_SCAN=1
  [ "$arg" = "--yes" ] && AUTO_YES=1
done

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}✅ %s${NC}\n" "$1"; }
err()     { printf "${RED}✘  %s${NC}\n" "$1"; }
warn()    { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
info()    { printf "${CYAN}   %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }
die()     { err "$1"; exit 1; }

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║   Crispy Portal — Update                    ║"
printf "║   %-44s ║\n" "$(date '+%Y-%m-%d %H:%M:%S')"
echo "╚══════════════════════════════════════════════╝"

# A cluster is updated by hand, one node at a time: this script's check goes
# through the local HAProxy, which another node can answer for
env_value() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"\r '; }
if [ -n "$(env_value NODE2_IP)$(env_value NODE3_IP)" ] && [ "$(env_value NODE2_IP)" != "$(env_value NODE1_IP)" ]; then
  err "This node belongs to a cluster: sudo sh ops/update.sh is for a standalone installation only"
  info "Follow docs/updating.md, section \"Updating a cluster\" (one node at a time)"
  exit 1
fi

# The new version would not start: stop while the running one still works
CPU_MISSING=$(missing_cpu_features)
if [ -n "$CPU_MISSING" ]; then
  err "$CPU_MSG $CPU_MISSING"
  info "$CPU_HINT"
  exit 1
fi

# ── 1/7 Validate .env ─────────────────────────────────────────────────────────
section "1/7 Validate .env"
sh ops/check-env.sh .env || die ".env invalid — fix before continuing"
ok ".env valid"

# ── 2/7 Pre-update backup ─────────────────────────────────────────────────────
section "2/7 Pre-update backup"
sh ops/backup.sh backups/pre-update || die "Backup failed — aborting (no data lost)"
ok "Pre-update backup done"

# ── 3/7 Tag current images for rollback ───────────────────────────────────────
section "3/7 Prepare rollback"
PREV_ID=$(sudo docker inspect --format='{{.Id}}' crispy-portal:latest 2>/dev/null || true)
if [ -n "$PREV_ID" ]; then
  sudo docker tag crispy-portal:latest crispy-portal:rollback 2>/dev/null || true
  ok "Current image tagged: crispy-portal:rollback"
fi
# The database image too: used only if the update is cancelled at the scan
sudo docker tag crispy-portal-patroni:latest crispy-portal-patroni:rollback 2>/dev/null || true

# ── 4/7 Build ─────────────────────────────────────────────────────────────────
section "4/7 Build"

BUILD_VERSION=$(grep '"version"' backend/package.json | head -1 | sed 's/.*"version": *"\([^"]*\)".*/\1/')
BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
BUILD_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")

export BUILD_VERSION BUILD_DATE BUILD_COMMIT
info "Version: ${BUILD_VERSION} · Commit: ${BUILD_COMMIT} · Date: ${BUILD_DATE}"

# HAProxy runs unprivileged: its mounted files must be readable by everyone
chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh

# sudo drops the caller's environment: hand the build values over explicitly
if sudo env BUILD_VERSION="$BUILD_VERSION" BUILD_DATE="$BUILD_DATE" BUILD_COMMIT="$BUILD_COMMIT" \
     docker compose build; then
  ok "Images built (the running version is unchanged)"
else
  die "Build failed — rollback not needed (old containers still running)"
fi

# Puts back the images of the running version: nothing was started
restore_images() {
  sudo docker tag crispy-portal:rollback crispy-portal:latest 2>/dev/null || true
  sudo docker tag crispy-portal-patroni:rollback crispy-portal-patroni:latest 2>/dev/null || true
  sudo docker rmi crispy-portal:rollback crispy-portal-patroni:rollback >/dev/null 2>&1 || true
}

# ── 5/7 CVE scan of the new images (optional) ─────────────────────────────────
section "5/7 CVE scan"
if [ "$SKIP_SCAN" -eq 1 ]; then
  warn "CVE scan skipped (--skip-scan)"
else
  if sh ops/scan.sh --fail-on-high; then
    ok "No HIGH/CRITICAL"
  else
    warn "HIGH/CRITICAL vulnerabilities detected, or scan incomplete (see above)"
    if [ "$AUTO_YES" -eq 0 ]; then
      printf "Continue anyway? [yes/NO]: "
      read -r CONFIRM
      if [ "$CONFIRM" != "yes" ]; then
        restore_images
        echo "Cancelled: the running version is unchanged."
        exit 0
      fi
    fi
  fi
fi

# ── 6/7 Deploy ────────────────────────────────────────────────────────────────
# A failed "up" goes straight to the automatic rollback: the old containers may
# still answer, and the health check below would then validate the old version.
section "6/7 Deploy"
DEPLOYED=1
if sudo docker compose up -d; then
  ok "Deploy started"
else
  err "Deploy failed"
  DEPLOYED=0
fi

# ── 7/7 Wait for app to be healthy ───────────────────────────────────────────
section "7/7 Health check"
HEALTHY=0
if [ "$DEPLOYED" -eq 1 ]; then
  info "Waiting for /readyz (max 5 min)…"
  for i in $(seq 1 60); do
    CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://localhost/readyz" 2>/dev/null)
    if [ "$CODE" = "200" ]; then
      HEALTHY=1; break
    fi
    printf "  Attempt %d/60 (status=%s)…\r" "$i" "$CODE"
    sleep 5
  done
  echo ""
fi

if [ "$HEALTHY" -eq 1 ]; then
  ok "/readyz → 200 — application operational"
  if ! sh ops/smoke.sh http://localhost; then
    # The app answers but behaves wrongly: no automatic rollback (the new
    # version may already have migrated the database). Keep the rollback images.
    err "Smoke tests FAILED — the update is NOT validated"
    err "  Inspect:  sudo docker compose logs app"
    err "  Rollback: sudo docker tag crispy-portal:rollback crispy-portal:latest && sudo docker tag crispy-portal-patroni:rollback crispy-portal-patroni:latest && sudo docker compose up -d"
    exit 1
  fi
  ok "Update complete"
  sudo docker rmi crispy-portal:rollback crispy-portal-patroni:rollback 2>/dev/null || true
else
  # ── AUTOMATIC ROLLBACK ────────────────────────────────────────────────────
  # Both images built by this script go back: the application and the database
  # (same PostgreSQL major version, so the data is read as before)
  if [ "$DEPLOYED" -eq 1 ]; then err "/readyz KO after 5 min — AUTOMATIC ROLLBACK"; else err "AUTOMATIC ROLLBACK"; fi
  if sudo docker inspect crispy-portal:rollback >/dev/null 2>&1; then
    sudo docker tag crispy-portal:rollback crispy-portal:latest
    sudo docker tag crispy-portal-patroni:rollback crispy-portal-patroni:latest 2>/dev/null || true
    sudo docker compose up -d
    RESTORED=0
    for i in $(seq 1 24); do
      CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://localhost/readyz" 2>/dev/null)
      [ "$CODE" = "200" ] && { RESTORED=1; break; }
      sleep 5
    done
    if [ "$RESTORED" -eq 1 ]; then
      ok "Rollback successful — previous version restored"
    else
      err "Rollback failed — manual intervention required"
      err "  sudo docker compose logs app patroni"
      err "  sudo sh ops/restore.sh backups/pre-update/<latest dump>"
    fi
  else
    warn "No rollback image available"
    err "  Check: sudo docker compose logs app"
  fi
  exit 1
fi
