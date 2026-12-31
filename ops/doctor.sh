#!/bin/sh
# ops/doctor.sh — Full stack diagnostic for Crispy Portal.
# Displays ✅/❌ for each check + resolution hint.
# Usage: ops/doctor.sh [project directory] (default: current directory)
# Returns 0 if everything is OK, 1 if problems are detected.
set -u

PROJECT_DIR="${1:-$(pwd)}"
ERRORS=0; WARNINGS=0

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}  ✅ %s${NC}\n" "$1"; }
warn()    { printf "${YELLOW}  ⚠  %s${NC}\n" "$1"; WARNINGS=$((WARNINGS+1)); }
err()     { printf "${RED}  ✘  %s${NC}\n" "$1"; ERRORS=$((ERRORS+1)); }
hint()    { printf "${CYAN}     → %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }

cd "$PROJECT_DIR" || { echo "Directory not found: $PROJECT_DIR"; exit 1; }

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║   Crispy Portal — Diagnostic report         ║"
printf "║   %-44s ║\n" "$(date '+%Y-%m-%d %H:%M:%S')"
echo "╚══════════════════════════════════════════════╝"

# ── Prerequisites ──────────────────────────────────────────────────────────────
section "Prerequisites"
if command -v docker >/dev/null 2>&1; then ok "Docker available"; else err "Docker not found"; hint "curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh"; fi
if docker compose version >/dev/null 2>&1; then ok "Docker Compose v2 available"; else err "docker compose (v2) not found"; fi
. ./ops/lib-cpu.sh
CPU_MISSING=$(missing_cpu_features)
if [ -z "$CPU_MISSING" ]; then ok "Processor suitable"; else err "$CPU_MSG $CPU_MISSING"; hint "$CPU_HINT"; fi

# ── .env file ─────────────────────────────────────────────────────────────────
section ".env file"
if [ -f .env ]; then
  ok ".env present"
  if sh ops/check-env.sh .env 2>&1 | grep -q '✘'; then
    err "Errors in .env — see below:"
    sh ops/check-env.sh .env 2>&1 | grep '✘' | while IFS= read -r line; do hint "$line"; done
  else
    ok ".env valid"
  fi
else
  err ".env missing"
  hint "cp .env.example .env && nano .env"
fi

# ── Permissions ───────────────────────────────────────────────────────────────
# The scripts of this folder run as root (sudo, cron, install.sh): a file that
# another account can change, or a parent folder that it can rename, would let
# that account run commands as root.
. ./ops/lib-perms.sh
section "Permissions"
LINKS=$(find . -type l -print 2>/dev/null | head -n 5)
if [ -n "$LINKS" ]; then
  err "Symbolic links in the folder (the release has none; root could follow them):"
  echo "$LINKS" | while IFS= read -r f; do hint "$f"; done
  hint "Remove them: sudo rm <link>"
fi
NOT_ROOT=$(find . ! -user 0 -print 2>/dev/null | head -n 5)
WRITABLE=$(find . \( -type f -o -type d \) -perm /022 -print 2>/dev/null | head -n 5)
if [ -n "$NOT_ROOT" ]; then
  err "Files that do not belong to root (the scripts run as root):"
  echo "$NOT_ROOT" | while IFS= read -r f; do hint "$f"; done
  hint "sudo chown -R root:root $(pwd) && sudo chmod -R go-w $(pwd)"
elif [ -n "$WRITABLE" ]; then
  err "Files that other accounts can change (the scripts run as root):"
  echo "$WRITABLE" | while IFS= read -r f; do hint "$f"; done
  hint "sudo chmod -R go-w $(pwd)"
else
  ok "Folder owned and writable by root only"
fi
# The folder itself is checked above (find includes "."); here its parents
if BAD_PARENT=$(unsafe_folder "$(dirname "$(pwd -P)")"); then
  err "Parent folder $BAD_PARENT can be changed by another account than root"
  hint "Move the installation under a folder of root (/opt/crispy-portal/crispy): docs/updating.md, Moving the installation to a safe folder"
else
  ok "Parent folders owned and writable by root only"
fi
# The files holding the secrets: .env and its copies, cluster.env, backups
READABLE=$(find . -maxdepth 1 -type f \( -name .env -o -name '.env.bak.*' -o -name cluster.env \) -perm /077 -print 2>/dev/null
           [ -d backups ] && find backups -perm /077 -print 2>/dev/null | head -n 3)
if [ -n "$READABLE" ]; then
  err "Files with secrets that other accounts can read:"
  echo "$READABLE" | while IFS= read -r f; do hint "$f"; done
  hint "sudo chmod 600 $(pwd)/.env* && sudo chmod -R go-rwx $(pwd)/backups"
else
  ok "Secrets (.env, backups) readable by root only"
fi
if [ -f cluster.env ]; then
  warn "cluster.env is still here: it holds every secret, delete it once the 3 nodes have joined"
  hint "sudo rm $(pwd)/cluster.env"
fi

# ── Docker containers ─────────────────────────────────────────────────────────
section "Docker containers"
for SVC in etcd patroni haproxy app; do
  # Read with Docker's own format, not with python3: a minimal Debian does not
  # have it, and every running container was then reported as not started
  CID=$(sudo docker compose ps -q "$SVC" 2>/dev/null | head -n 1)
  STATUS=absent
  [ -z "$CID" ] || STATUS=$(sudo docker inspect \
    -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CID" 2>/dev/null || echo unknown)
  case "$STATUS" in
    healthy)       ok "${SVC} — healthy" ;;
    running)       warn "${SVC} — running (no healthcheck)" ;;
    absent)        err "${SVC} — not started"; hint "sudo docker compose up -d --build" ;;
    *)             err "${SVC} — ${STATUS}"; hint "sudo docker compose logs ${SVC}" ;;
  esac
done

# ── etcd cluster ──────────────────────────────────────────────────────────────
section "etcd cluster"
if sudo docker compose exec -T etcd etcdctl endpoint health >/dev/null 2>&1; then
  ok "etcd endpoint healthy"
  MEMBERS=$(sudo docker compose exec -T etcd etcdctl member list 2>/dev/null | wc -l | tr -d ' ')
  ok "${MEMBERS} member(s) in the etcd cluster"
else
  err "etcd not responding"
  hint "sudo docker compose logs etcd"
  hint "sudo docker compose exec etcd etcdctl endpoint health"
fi

# ── Patroni / PostgreSQL ──────────────────────────────────────────────────────
section "Patroni cluster"
PATRONI_OUT=$(sudo docker compose exec -T patroni patronictl -c /tmp/patroni.yml list 2>/dev/null || true)
if echo "$PATRONI_OUT" | grep -q 'Leader'; then
  ok "Patroni: Leader found"
  LEADER=$(echo "$PATRONI_OUT" | grep 'Leader' | awk '{print $2}')
  ok "Current leader: ${LEADER}"
  REPLICAS=$(echo "$PATRONI_OUT" | grep -c 'Replica' || true)
  if [ "$REPLICAS" -gt 0 ]; then ok "${REPLICAS} replica(s)"; else warn "No replica (normal in standalone mode)"; fi
else
  err "Patroni: no leader detected"
  hint "sudo docker compose logs patroni"
  hint "curl http://\${NODE_IP}:8008/health"
fi
# Check database exists
DB_OK=$(sudo docker compose exec -T patroni psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='dashboard'" 2>/dev/null | tr -d '[:space:]')
if [ "$DB_OK" = "1" ]; then ok "Database 'dashboard' present"; else err "Database 'dashboard' missing"; hint "sudo docker compose exec patroni psql -U postgres -c \"CREATE DATABASE dashboard OWNER dashboard;\""; fi

# ── Cluster network ───────────────────────────────────────────────────────────
# Only in a cluster (3 different node addresses in .env). Checks what runs on the
# host rather than in Docker, so the other sections cannot see it:
# - the firewall (ops/install.sh firewall): etcd has no password, so ports
#   2379/2380, Patroni and PostgreSQL must only be reachable by the nodes;
# - keepalived, when the virtual IP is managed on the nodes (VIP_IP in .env):
#   installed and running, and the virtual IP held by a single node. Two holders
#   make the portal answer only part of the time. That last check needs arping
#   (package iputils-arping): no reply on the holder, one address elsewhere.
env_get() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"\r '; }

# Names the machines that answered the ARP request for the virtual IP: this
# node (MAC of its interface), another node (MAC from the neighbour table,
# after a ping fills it), or a device that is not a node. A MAC that is not a
# node usually comes from the network answering in a node's place (proxy ARP,
# ARP suppression of a virtual network such as NSX keeping an old binding).
# Uses MAC_LIST and IFACE from the caller.
vip_answers() {
  _own=$(tr 'A-F' 'a-f' < "/sys/class/net/$IFACE/address" 2>/dev/null)
  for _mac in $MAC_LIST; do
    _who=""
    [ "$_mac" = "$_own" ] && _who="this node"
    for _i in 1 2 3; do
      [ -n "$_who" ] && break
      _ip=$(env_get "NODE${_i}_IP"); [ -n "$_ip" ] || continue
      ping -c 1 -W 1 "$_ip" >/dev/null 2>&1 || true
      _m=$(ip neigh show "$_ip" 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "lladdr") print $(i + 1)}' | tr 'A-F' 'a-f' | head -1)
      [ "$_m" = "$_mac" ] && _who="$(env_get "NODE${_i}_NAME") ($_ip)"
    done
    [ -n "$_who" ] || _who="not a node: the network may answer in a node's place (proxy ARP, a virtual network keeping an old address)"
    hint "Answer from $_mac: $_who"
  done
}
N1=$(env_get NODE1_IP); N2=$(env_get NODE2_IP)
if [ -n "$N2" ] && [ "$N2" != "$N1" ]; then
  section "Cluster network"
  if sudo iptables -S DOCKER-USER 2>/dev/null | grep -q 'CRISPY-FW'; then
    ok "Firewall active: cluster ports reserved to the nodes"
    systemctl is-enabled crispy-firewall >/dev/null 2>&1 \
      || { warn "Firewall rules present, but not reapplied at boot"; hint "sudo sh ops/install.sh firewall"; }
  else
    warn "No firewall: etcd (no password), Patroni and PostgreSQL are reachable from the whole network"
    hint "sudo sh ops/install.sh firewall   (see docs/install-cluster.md)"
  fi

  VIP=$(env_get VIP_IP)
  if [ -z "$VIP" ]; then
    ok "No virtual IP on the nodes (VIP_IP empty): entry point managed by your load balancer"
  elif ! command -v keepalived >/dev/null 2>&1; then
    err "keepalived is not installed: this node can never take the virtual IP ${VIP}"
    hint "sudo sh ops/install.sh vip"
  elif ! systemctl is-active keepalived >/dev/null 2>&1; then
    err "keepalived is installed but not running"
    hint "sudo systemctl enable --now keepalived ; journalctl -u keepalived"
  else
    ok "keepalived running"
    HERE=0
    ip -br addr 2>/dev/null | grep -qwF -- "$VIP" && HERE=1
    if [ "$HERE" -eq 1 ]; then ok "This node holds the virtual IP ${VIP}"; else ok "The virtual IP ${VIP} is held by another node"; fi
    IFACE=$(ip -o route get "$VIP" 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -1)
    [ "$HERE" -eq 1 ] && IFACE=$(ip -o addr 2>/dev/null | awk -v ip="$VIP" 'index($4, ip"/")==1 {print $2; exit}')
    if ! command -v arping >/dev/null 2>&1; then
      hint "To check that a single node holds the virtual IP: sudo apt-get install -y iputils-arping"
    elif [ -z "$IFACE" ]; then
      warn "Network interface of the virtual IP not found: single holder not checked"
    else
      MAC_LIST=$(sudo arping -c 3 -w 4 -I "$IFACE" "$VIP" 2>/dev/null | grep -oE '\[[0-9A-Fa-f:]{17}\]' | tr -d '[]' | tr 'A-F' 'a-f' | sort -u)
      MACS=$(printf '%s\n' "$MAC_LIST" | grep -c . || true)
      if [ "$HERE" -eq 1 ] && [ "$MACS" -gt 0 ]; then
        err "Another machine also answers for the virtual IP ${VIP}: the portal will answer only part of the time"
        vip_answers
        hint "On each node: ip -br a | grep ${VIP} ; journalctl -u keepalived"
      elif [ "$HERE" -eq 0 ] && [ "$MACS" -gt 1 ]; then
        err "${MACS} machines answer for the virtual IP ${VIP}: the portal will answer only part of the time"
        vip_answers
        hint "On each node: ip -br a | grep ${VIP} ; journalctl -u keepalived"
      elif [ "$HERE" -eq 0 ] && [ "$MACS" -eq 0 ]; then
        err "Nobody answers for the virtual IP ${VIP}"
        hint "On each node: systemctl status keepalived ; journalctl -u keepalived"
      else
        ok "A single node holds the virtual IP"
      fi
    fi
  fi
fi

# ── Application ───────────────────────────────────────────────────────────────
section "Application"
NODE_IP=$(grep -v '^#' .env 2>/dev/null | grep '^NODE_IP=' | cut -d= -f2 | tr -d ' ' || echo "localhost")
[ -z "$NODE_IP" ] && NODE_IP="localhost"
HEALTH=$(curl -s --max-time 5 "http://${NODE_IP}/healthz" 2>/dev/null)
if echo "$HEALTH" | grep -q '"ok":true'; then ok "/healthz → OK"; else err "/healthz → KO"; hint "sudo docker compose logs app"; fi

READYZ=$(curl -s --max-time 5 "http://${NODE_IP}/readyz" 2>/dev/null)
if echo "$READYZ" | grep -q '"ok":true'; then ok "/readyz → DB reachable"; else err "/readyz → DB unreachable"; hint "sudo docker compose logs app | grep -i 'database\|error'"; fi

VER=$(curl -sL --max-time 5 "http://${NODE_IP}/version" 2>/dev/null | sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p' | head -n 1)
ok "App version: ${VER:-?}"

# The container reads .env only when it is created: after editing APP_BASE_URL a
# plain "restart" keeps the old value (SSO then keeps redirecting to the old name)
FILE_URL=$(sed -n 's/^APP_BASE_URL=//p' .env 2>/dev/null | tail -1 | tr -d '"'"'"' \r')
RUN_URL=$(sudo docker compose exec -T app printenv APP_BASE_URL 2>/dev/null | tr -d '\r')
if [ -n "$FILE_URL" ] || [ -n "$RUN_URL" ]; then
  if [ "$FILE_URL" = "$RUN_URL" ]; then
    ok "APP_BASE_URL applied: ${RUN_URL}"
  else
    err "APP_BASE_URL differs: .env has '${FILE_URL}', the running app uses '${RUN_URL}'"
    hint "sudo docker compose up -d --force-recreate app   (a restart does not re-read .env)"
  fi
fi

# ── Disk space ────────────────────────────────────────────────────────────────
section "Disk space"
DISK_USAGE=$(df -h . | awk 'NR==2{print $5}' | tr -d '%')
if [ -n "$DISK_USAGE" ]; then
  if [ "$DISK_USAGE" -ge 90 ]; then
    err "Disk ${DISK_USAGE}% full — risk of DB crash"
    hint "sudo docker system prune && sudo docker volume ls"
  elif [ "$DISK_USAGE" -ge 75 ]; then
    warn "Disk at ${DISK_USAGE}% — monitor"
  else
    ok "Disk at ${DISK_USAGE}%"
  fi
fi

# Size of the database volume. The volume lives under Docker's folder, readable
# by root only: both the lookup and du go through sudo.
PG_CID=$(sudo docker compose ps -q patroni 2>/dev/null | head -n 1)
if [ -n "$PG_CID" ]; then
  PG_DIR=$(sudo docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Source}}{{end}}{{end}}' "$PG_CID" 2>/dev/null || true)
  # shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
  PG_SIZE=$([ -n "$PG_DIR" ] && sudo du -sh "$PG_DIR" 2>/dev/null | cut -f1 || true)
  if [ -n "$PG_SIZE" ]; then
    ok "Database volume: ${PG_SIZE} (${PG_DIR})"
  else
    warn "Size of the database volume unknown"
  fi
fi

# Docker's folder can be on another disk than this one
DOCKER_ROOT=$(sudo docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)
[ -n "$DOCKER_ROOT" ] || DOCKER_ROOT=/var/lib/docker
D_USAGE=$(sudo df -P "$DOCKER_ROOT" 2>/dev/null | awk 'NR==2{print $5}' | tr -d '%')
if [ -n "$D_USAGE" ]; then
  if [ "$D_USAGE" -ge 90 ]; then err "Docker folder ($DOCKER_ROOT) on a disk ${D_USAGE}% full"
  elif [ "$D_USAGE" -ge 75 ]; then warn "Docker folder ($DOCKER_ROOT) on a disk at ${D_USAGE}%"
  else ok "Docker folder ($DOCKER_ROOT) on a disk at ${D_USAGE}%"; fi
fi

# Container logs: where they are and what they weigh on this node. From 1.14.0
# docker-compose.yml limits them to 3 files of 10 MB per container; a
# container created by an older version keeps no limit until it is recreated.
for SVC in etcd patroni haproxy app; do
  CID=$(sudo docker compose ps -q "$SVC" 2>/dev/null | head -1)
  [ -n "$CID" ] || continue
  LOGP=$(sudo docker inspect -f '{{.LogPath}}' "$CID" 2>/dev/null || true)
  [ -n "$LOGP" ] || { ok "Logs of $SVC: sent to another logging driver"; continue; }
  # The folder is readable by root only: the file names are expanded by sudo's shell
  SIZE=$(sudo sh -c 'du -ch "$1"* 2>/dev/null | tail -1 | cut -f1' sh "$LOGP")
  MAXS=$(sudo docker inspect -f '{{index .HostConfig.LogConfig.Config "max-size"}}' "$CID" 2>/dev/null || true)
  case "$MAXS" in
    ""|"<no value>")
      warn "Logs of $SVC: ${SIZE:-?}, without size limit — $LOGP"
      hint "the limit applies once the container is created again: sudo docker compose up -d" ;;
    *) ok "Logs of $SVC: ${SIZE:-?} (at most 3 × $MAXS) — $LOGP" ;;
  esac
done

# ── TLS certificate (the one HAProxy presents) ───────────────────────────────
section "HTTPS"
if ! command -v openssl >/dev/null 2>&1; then
  warn "openssl not available on this machine: certificate not checked"
else
  CERT=$(echo | timeout 8 openssl s_client -connect "${NODE_IP}:443" 2>/dev/null | openssl x509 2>/dev/null)
  if [ -z "$CERT" ]; then
    err "No HTTPS answer on ${NODE_IP}:443"
    hint "sudo docker compose logs haproxy app"
  else
    EXP=$(printf '%s\n' "$CERT" | openssl x509 -noout -enddate | cut -d= -f2)
    if ! printf '%s\n' "$CERT" | openssl x509 -noout -checkend 0 >/dev/null; then
      err "TLS certificate expired (${EXP})"
      hint "Upload a new certificate: administration, HTTPS tab"
    elif ! printf '%s\n' "$CERT" | openssl x509 -noout -checkend 2592000 >/dev/null; then
      warn "TLS certificate expires within 30 days (${EXP})"
      hint "Upload a new certificate: administration, HTTPS tab"
    else
      ok "TLS certificate valid until ${EXP}"
    fi
    # Same subject and issuer: the certificate generated at installation
    SUBJECT=$(printf '%s\n' "$CERT" | openssl x509 -noout -subject | sed 's/^subject=//')
    ISSUER=$(printf '%s\n' "$CERT" | openssl x509 -noout -issuer | sed 's/^issuer=//')
    [ "$SUBJECT" != "$ISSUER" ] || hint "Self-signed certificate: browsers show a warning"
  fi
fi

# Automatic certificate (ACME): waiting for DNS records, or failed
ACME=$(sudo docker compose exec -T patroni psql -U postgres -d dashboard -tAc \
  "SELECT status || CASE WHEN status = 'pending' AND dns_created IS NOT NULL THEN '-auto' ELSE '' END FROM acme WHERE enabled" \
  2>/dev/null | tr -d '[:space:]')
case "$ACME" in
  idle) ok "Automatic certificate renewal: up to date" ;;
  pending-auto) ok "Automatic certificate renewal: in progress (records created at the domain host)" ;;
  pending)
    err "Automatic certificate renewal: DNS records to create"
    hint "Administration, HTTPS tab: create the records shown, then click Check" ;;
  error)
    err "Automatic certificate renewal failed"
    hint "Administration, HTTPS tab: read the error, then request the certificate again" ;;
esac

# ── Last backup ───────────────────────────────────────────────────────────────
section "Backups"
# Read from the local PostgreSQL: every node, leader or replica, has the marker
# that ops/backup.sh wrote, whichever node it ran on
marker() {
  sudo docker compose exec -T patroni psql -U postgres -d dashboard -tAc \
    "SELECT value FROM settings WHERE key='$1'" 2>/dev/null
}
if ! LAST_BACKUP=$(marker last_backup_at); then
  warn "Cannot read the database on this node: last backup unknown"
  hint "sudo docker compose logs patroni"
elif [ -z "$LAST_BACKUP" ]; then
  warn "No backup recorded"
  hint "sudo sh ops/backup.sh  (then schedule with sudo sh ops/install-cron.sh)"
else
  BACKUP_NODE=$(marker last_backup_node)
  BACKUP_FILE=$(marker last_backup_file)
  if [ -z "$BACKUP_NODE" ]; then
    ok "Last backup: ${LAST_BACKUP} (node not recorded: run sudo sh ops/backup.sh again)"
  else
    THIS_NODE=$(sed -n 's/^NODE_NAME=//p' .env 2>/dev/null | head -n 1 | tr -cd 'A-Za-z0-9._-')
    [ -n "$THIS_NODE" ] || THIS_NODE=$(hostname)
    HERE=""; [ "$BACKUP_NODE" != "$THIS_NODE" ] || HERE=" (this node)"
    ok "Last backup: ${LAST_BACKUP} on ${BACKUP_NODE}${HERE}"
    hint "File on that node: ${BACKUP_FILE}"
  fi
fi

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
echo "╔══════════════════════════════════════════════╗"
if [ "$ERRORS" -gt 0 ]; then
  printf "${RED}║  ✘  %d error(s)  ·  %d warning(s)           ║${NC}\n" "$ERRORS" "$WARNINGS"
  echo "╚══════════════════════════════════════════════╝"
  echo ""
  exit 1
elif [ "$WARNINGS" -gt 0 ]; then
  printf "${YELLOW}║  ⚠  0 errors  ·  %d warning(s)              ║${NC}\n" "$WARNINGS"
  echo "╚══════════════════════════════════════════════╝"
  echo ""
  exit 0
else
  printf '%b\n' "${GREEN}║  ✅  All checks passed                        ║${NC}"
  echo "╚══════════════════════════════════════════════╝"
  echo ""
  exit 0
fi
