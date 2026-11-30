#!/bin/sh
# ops/upgrade.sh — Upgrades THIS node to a released version, fetched with git.
# Usage: run from the project folder:  sh ops/upgrade.sh vX.Y.Z [--yes]
# Works for a standalone installation and for a cluster, one node at a time:
# replicas first, leader last (after a switchover).
# It refuses to start if files were edited by hand or if the cluster is not
# healthy. It never removes a volume. No automatic rollback: on failure it prints
# the commands to go back.
# Returns 0 on success, 1 otherwise.
#
# Everything is inside functions, called on the last line: the shell has read the
# whole file before "git checkout" replaces it.
set -u

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}✅ %s${NC}\n" "$1"; }
err()     { printf "${RED}✘  %s${NC}\n" "$1"; }
warn()    { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
info()    { printf "${CYAN}   %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }
die()     { err "$1"; exit 1; }

env_get() {
  _v=$(grep "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r')
  case "$_v" in
    \"*\") _v=${_v#\"}; _v=${_v%\"} ;;
    \'*\') _v=${_v#\'}; _v=${_v%\'} ;;
    *) _v=${_v%% #*} ;;
  esac
  printf '%s' "$_v"
}

# Checks the Patroni cluster as seen from this node. Prints this node's role
# ("leader" or "replica") on success, the problem on failure.
cluster_state() {
  sudo docker compose exec -T patroni patronictl -c /tmp/patroni.yml list -f json 2>/dev/null |
    python3 -c '
import json, sys
node, expected = sys.argv[1], int(sys.argv[2])
try:
    members = json.load(sys.stdin)
except ValueError:
    sys.exit(print("Patroni does not answer on this node") or 1)
def fail(message):
    print(message)
    sys.exit(1)
if len(members) != expected:
    fail("%d database member(s) seen, %d expected" % (len(members), expected))
if sum(m.get("Role") == "Leader" for m in members) != 1:
    fail("there is not exactly one leader")
for m in members:
    if m.get("Role") == "Leader":
        if m.get("State") != "running":
            fail("leader %s is %s" % (m.get("Member"), m.get("State")))
    else:
        if m.get("State") != "streaming":
            fail("replica %s is %s, not streaming" % (m.get("Member"), m.get("State")))
        if m.get("Lag in MB") not in (0, 1):
            fail("replica %s is late (lag: %s MB)" % (m.get("Member"), m.get("Lag in MB")))
mine = [m for m in members if m.get("Member") == node]
if not mine:
    fail("this node (%s) is not a member of the cluster" % node)
print("leader" if mine[0].get("Role") == "Leader" else "replica")
' "$(env_get NODE_NAME)" "$NODES"
}

http_code() {
  curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$1" 2>/dev/null || true
}

restore_images() {
  for IMG in crispy-portal crispy-portal-patroni; do
    sudo docker image inspect "$IMG:previous" >/dev/null 2>&1 &&
      sudo docker tag "$IMG:previous" "$IMG:latest"
  done
}

# Nothing has been restarted yet: put the code and images back
abort_before_restart() {
  if [ "$RERUN" -eq 0 ]; then
    git -c advice.detachedHead=false checkout -q "$PREVIOUS"
    restore_images
  fi
  die "$1 — the running version was not touched"
}

rollback_help() {
  echo ""
  echo "To go back to the previous version, on this node:"
  echo "  sudo docker compose down                 # WITHOUT -v"
  echo "  git checkout $PREVIOUS"
  echo "  sudo docker tag crispy-portal:previous crispy-portal:latest"
  echo "  sudo docker tag crispy-portal-patroni:previous crispy-portal-patroni:latest"
  echo "  sudo docker compose up -d                # without --build"
  [ -z "$MIGRATIONS" ] ||
    warn "This version changes the database: going back may also require restoring the backup."
}

main() {
  TARGET=""; AUTO_YES=0
  for arg in "$@"; do
    case "$arg" in
      --yes) AUTO_YES=1 ;;
      v[0-9]*) TARGET="$arg" ;;
      *) die "Unknown argument: $arg (usage: sh ops/upgrade.sh vX.Y.Z [--yes])" ;;
    esac
  done
  [ -n "$TARGET" ] || die "Usage: sh ops/upgrade.sh vX.Y.Z [--yes]"

  # ── 1/6 Checks ──────────────────────────────────────────────────────────────
  section "1/6 Checks"
  [ -f docker-compose.yml ] && [ -f .env ] ||
    die "Run this from the project folder (docker-compose.yml and .env)"
  # git must use the account holding the deploy key, and keep file ownership
  [ -z "${SUDO_USER:-}" ] || die "Run without sudo: the script calls sudo itself when needed"
  command -v git >/dev/null 2>&1 || die "git is not installed"
  git rev-parse --verify -q HEAD >/dev/null 2>&1 ||
    die "This folder is not attached to the repository (DEPLOYMENT.md, \"Upgrading with git\")"

  CHANGED=$(git status --porcelain --untracked-files=no) || die "git status failed"
  if [ -n "$CHANGED" ]; then
    err "Files were modified on this node; an upgrade would overwrite them:"
    echo "$CHANGED"
    die "Review them with \"git diff\" before upgrading"
  fi
  ok "No local modification"

  git fetch -q --tags origin || die "Could not fetch from the repository (network, deploy key?)"
  git rev-parse -q --verify "refs/tags/${TARGET}^{commit}" >/dev/null ||
    die "Version ${TARGET} does not exist"

  PREVIOUS=$(git describe --tags --exact-match 2>/dev/null || git rev-parse HEAD)
  TARGET_COMMIT=$(git rev-parse "refs/tags/${TARGET}^{commit}")
  RERUN=0
  if [ "$(git rev-parse HEAD)" = "$TARGET_COMMIT" ]; then
    # Typically a second attempt: keep the rollback point of the first one
    RERUN=1
    PREVIOUS=$(cat backups/upgrade-previous 2>/dev/null || echo "$PREVIOUS")
    warn "The code is already ${TARGET}: it will be rebuilt and restarted"
  elif git merge-base --is-ancestor "$TARGET_COMMIT" HEAD; then
    warn "${TARGET} is OLDER than the installed version"
  fi
  MIGRATIONS=$(git diff --name-only HEAD "$TARGET_COMMIT" -- backend/src/db/migrations)

  [ -n "$(sudo docker compose ps -q 2>/dev/null)" ] ||
    die "No running container for this project: check COMPOSE_PROJECT_NAME and \"sudo docker compose ps\""

  NODE_IP=$(env_get NODE_IP)
  [ -n "$NODE_IP" ] || die "NODE_IP is missing from .env"
  NODES=0
  for key in NODE1_IP NODE2_IP NODE3_IP; do
    [ -z "$(env_get $key)" ] || NODES=$((NODES + 1))
  done

  if [ "$NODES" -gt 1 ]; then
    ROLE=$(cluster_state) || die "Cluster not healthy: ${ROLE} — upgrade not started"
    ok "Cluster healthy; this node is a ${ROLE}"
    if [ "$ROLE" = "leader" ]; then
      err "This node is the leader: upgrade the replicas first, then move the leader role:"
      die "sudo docker compose exec patroni patronictl -c /tmp/patroni.yml switchover"
    fi
  else
    ok "Standalone installation"
  fi

  echo ""
  info "Installed: ${PREVIOUS}"
  info "Target   : ${TARGET}"
  info "This node will be restarted (a few seconds to a few minutes)."
  [ -z "$MIGRATIONS" ] || warn "This version changes the database schema or data"
  if [ "$AUTO_YES" -eq 0 ]; then
    printf "Continue? [yes/NO]: "
    read -r CONFIRM
    [ "$CONFIRM" = "yes" ] || { echo "Cancelled."; exit 0; }
  fi

  # ── 2/6 Backup ──────────────────────────────────────────────────────────────
  section "2/6 Database backup"
  sh ops/backup.sh backups/pre-upgrade || die "Backup failed — nothing was changed"

  # ── 3/6 Rollback point ──────────────────────────────────────────────────────
  section "3/6 Rollback point"
  if [ "$RERUN" -eq 1 ]; then
    warn "Rollback point left as it was (code: ${PREVIOUS})"
  else
    for IMG in crispy-portal crispy-portal-patroni; do
      sudo docker tag "$IMG:latest" "$IMG:previous" || die "Cannot tag $IMG:latest — nothing was changed"
    done
    echo "$PREVIOUS" > backups/upgrade-previous
    ok "Images tagged :previous (code: ${PREVIOUS})"
  fi

  # ── 4/6 Code ────────────────────────────────────────────────────────────────
  section "4/6 Get ${TARGET}"
  git -c advice.detachedHead=false checkout -q "refs/tags/${TARGET}" ||
    die "git checkout failed — nothing was restarted"
  # HAProxy runs unprivileged: its mounted files must be readable by everyone
  chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh
  sh ops/check-env.sh .env || abort_before_restart ".env is not valid for ${TARGET}"

  # ── 5/6 Build and restart ───────────────────────────────────────────────────
  section "5/6 Build and restart"
  BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  BUILD_COMMIT=$(git rev-parse --short HEAD)
  export BUILD_DATE BUILD_COMMIT
  # Built while the node is still serving; sudo needs the variables explicitly
  sudo env BUILD_DATE="$BUILD_DATE" BUILD_COMMIT="$BUILD_COMMIT" docker compose build ||
    abort_before_restart "Build failed"
  if ! { sudo docker compose down && sudo docker compose up -d; }; then
    err "Restart failed"
    rollback_help
    exit 1
  fi

  # ── 6/6 Health check ────────────────────────────────────────────────────────
  section "6/6 Health check"
  info "Waiting for this node (max 5 min)…"
  HEALTHY=0; PROBLEM=""
  for i in $(seq 1 60); do
    # This node's own application (port 3000), then its HAProxy
    APP=$(http_code "http://${NODE_IP}:3000/readyz")
    WEB=$(http_code "http://localhost/readyz")
    if [ "$APP" != "200" ] || [ "$WEB" != "200" ]; then
      PROBLEM="application=${APP} haproxy=${WEB}"
    elif [ "$NODES" -gt 1 ] && ! PROBLEM=$(cluster_state); then
      :
    else
      HEALTHY=1; break
    fi
    printf "  Attempt %d/60 (%s)\n" "$i" "$PROBLEM"
    sleep 5
  done

  if [ "$HEALTHY" -ne 1 ]; then
    err "Node not healthy after 5 minutes: ${PROBLEM}"
    info "Logs: sudo docker compose logs --tail=50"
    info "Do NOT upgrade another node."
    rollback_help
    exit 1
  fi

  ok "This node runs ${TARGET} and is healthy"
  if [ "$NODES" -gt 1 ]; then
    info "Next: the other replica. When both replicas are done, move the leader role"
    info "(sudo docker compose exec patroni patronictl -c /tmp/patroni.yml switchover),"
    info "then run this script on the former leader."
  fi
}

main "$@"; exit $?
