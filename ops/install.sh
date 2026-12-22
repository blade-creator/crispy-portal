#!/bin/sh
# ops/install.sh — Guided installation of Crispy Portal.
#
#   ops/install.sh init               first node: ask questions, create .env
#   ops/install.sh join cluster.env   other nodes: create .env from node 1's file
#   ops/install.sh check              verify prerequisites before starting
#   ops/install.sh start              start the stack and follow the progress
#   ops/install.sh status             show which nodes are ready
#   ops/install.sh vip [--print-only] configure the virtual IP (keepalived)
#   ops/install.sh firewall [--remove|--yes] reserve the cluster ports to the nodes
#                                     (--yes: apply without asking, used by install.sh)
#
# Nothing runs as root without your confirmation. .env is read, never sourced.
set -u

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR" || exit 1
ENV_FILE="$PROJECT_DIR/.env"
. "$PROJECT_DIR/ops/lib-cpu.sh"
CLUSTER_FILE="$PROJECT_DIR/cluster.env"
KEEPALIVED_CONF="${KEEPALIVED_CONF:-/etc/keepalived/keepalived.conf}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-900}"
WAIT_INTERVAL="${WAIT_INTERVAL:-5}"
PORTS="80 443 3000 5432 8008 2379 2380"

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}✅ %s${NC}\n" "$1"; }
warn()    { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
err()     { printf "${RED}✘  %s${NC}\n" "$1"; }
info()    { printf "${CYAN}   %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }
die()     { err "$1"; exit 1; }

TMP_FILES=""
cleanup() { stty echo 2>/dev/null || true; for f in $TMP_FILES; do rm -f "$f"; done; }
trap cleanup EXIT
trap 'exit 130' INT TERM

# ── Input helpers ─────────────────────────────────────────────────────────────
# (clean_typed, has_control and read_typed: same code in install.sh at the root, which must
# stay a single self-contained file. Change both.)
# clean_typed TEXT → the text as the user sees it on the screen.
# Depending on the terminal, Backspace sends ^H or ^? (DEL), and the server only
# treats one of them as "erase": the other one is stored in the answer, while the
# screen looks right. Each one is applied here to the character before it.
# LC_ALL=C with the \200-\277 range: a UTF-8 character is erased as a whole,
# whatever the language of the server.
_erase=$(printf '\b\177'); _utf8_next=$(printf '\200-\277')
clean_typed() {
  printf '%s\n' "$1" | LC_ALL=C sed -e ':a' \
    -e "s/[^$_erase$_utf8_next][$_utf8_next]*[$_erase]//" -e 'ta' \
    -e "s/^[$_erase]*//" -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'
}
# Left after that: arrow keys and the like, which cannot be interpreted
has_control() { printf '%s' "$1" | LC_ALL=C grep -q '[[:cntrl:]]'; }
CONTROL_MSG="The answer contains invisible characters (arrow keys?): type it again"

# read_typed PROMPT → one line typed on the terminal (stdin), in REPLY.
# bash edits the line with readline: Backspace erases on the screen whatever the
# terminal sends, and the arrow keys work. Without bash, or without a terminal,
# the plain "read" of sh is used and clean_typed corrects the answer afterwards.
# (Passwords do not use it: they are not shown, clean_typed is enough.)
read_typed() {
  if [ -t 0 ] && [ -t 2 ] && command -v bash >/dev/null 2>&1; then
    # shellcheck disable=SC2016  # expanded by bash, not here
    REPLY=$(bash -c 'read -e -r -p "$1" line || exit 1; printf "%s\n" "$line"' bash "$1") || return 1
  else
    printf '%s' "$1"
    read -r REPLY || return 1
  fi
  REPLY=$(clean_typed "$REPLY")
}

# ask "Question" "default" → answer in REPLY
ask() {
  while :; do
    read_typed "$1${2:+ [$2]}: " || die "Input closed — aborting"
    has_control "$REPLY" || break
    err "$CONTROL_MSG"
  done
  [ -n "$REPLY" ] || REPLY="${2:-}"
}

ask_secret() {
  while :; do
    printf '%s: ' "$1"
    stty -echo 2>/dev/null || true
    read -r REPLY || die "Input closed — aborting"
    stty echo 2>/dev/null || true
    echo ""
    REPLY=$(clean_typed "$REPLY")
    has_control "$REPLY" || break
    err "$CONTROL_MSG"
  done
}

# confirm "Question" → true only if the user types "yes"
confirm() {
  read_typed "$1 [yes/NO]: " || return 1
  [ "$REPLY" = "yes" ]
}

# ── Validation and detection ──────────────────────────────────────────────────
valid_ip() {
  printf '%s\n' "$1" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || return 1
  for o in $(printf '%s' "$1" | tr '.' ' '); do
    [ "$o" -le 255 ] 2>/dev/null || return 1
  done
  case "$1" in 0.*|127.*) return 1 ;; esac
}
valid_cidr() {   # address or address/prefix
  case "$1" in
    */*) valid_ip "${1%/*}" && valid_number "${1#*/}" 8 32 ;;
    *)   valid_ip "$1" ;;
  esac
}
valid_name() { printf '%s\n' "$1" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9-]{0,62}$'; }
valid_number() { printf '%s\n' "$1" | grep -Eq '^[0-9]+$' && [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]; }

# Lines "interface address prefix" of this machine (Docker interfaces excluded)
local_addresses() {
  ip -4 -o addr show scope global 2>/dev/null |
    awk '$2 !~ /^(docker|br-|veth)/ { split($4, a, "/"); print $2, a[1], a[2] }'
}
interface_of() { local_addresses | awk -v ip="$1" '$2 == ip { print $1; exit }'; }
prefix_of()    { local_addresses | awk -v ip="$1" '$2 == ip { print $3; exit }'; }

random_hex() {   # random_hex BYTES
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"
  else od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; echo; fi
}

# env_get KEY [FILE] — value of a KEY=value line, without quotes
env_get() {
  _v=$(grep "^$1=" "${2:-$ENV_FILE}" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r')
  case "$_v" in
    \"*\") _v=${_v#\"}; _v=${_v%\"} ;;
    \'*\') _v=${_v#\'}; _v=${_v%\'} ;;
    *) _v=${_v%% #*} ;;
  esac
  printf '%s' "$_v"
}

need_env() { [ -f "$ENV_FILE" ] || die ".env not found — run: sudo sh ops/install.sh init (or join)"; }

# IP addresses of the declared nodes, one per line
node_ips() {
  for i in 1 2 3; do
    _ip=$(env_get "NODE${i}_IP")
    [ -n "$_ip" ] && printf '%s\n' "$_ip"
  done | awk '!seen[$0]++'
}
node_name_of() {
  for i in 1 2 3; do
    if [ "$(env_get "NODE${i}_IP")" = "$1" ]; then
      _n=$(env_get "NODE${i}_NAME"); printf '%s' "${_n:-$1}"; return
    fi
  done
  printf '%s' "$1"
}

# Protects an existing .env: replacing its secrets breaks existing data
protect_env() {
  [ -f "$ENV_FILE" ] || return 0
  warn ".env already exists."
  warn "A new configuration does not match data already created with the old one."
  read_typed 'Type "overwrite" to replace it (a copy is kept): ' || REPLY=""
  [ "$REPLY" = "overwrite" ] || die "Nothing changed"
  _bak="$ENV_FILE.bak.$(date +%Y%m%d_%H%M%S)"
  (umask 077; cp "$ENV_FILE" "$_bak") || die "Cannot back up .env"
  chmod 600 "$_bak"
  info "Previous file saved as $(basename "$_bak")"
}

# write_env NODE_NAME NODE_IP PRIORITY INTERFACE SHARED_FILE
write_env() {
  _tmp=$(mktemp "$PROJECT_DIR/.env.new.XXXXXX") || die "Cannot write in $PROJECT_DIR"
  TMP_FILES="$TMP_FILES $_tmp"
  {
    echo "# Crispy Portal — generated by ops/install.sh on $(date '+%Y-%m-%d %H:%M')"
    echo ""
    echo "# ── This node only ──"
    echo "NODE_NAME=$1"
    echo "NODE_IP=$2"
    if [ -n "$3" ]; then
      echo "VRRP_PRIORITY=$3"
      echo "VRRP_INTERFACE=$4"
    fi
    echo ""
    echo "# ── Identical on every node ──"
    grep -vE '^(NODE_NAME|NODE_IP|VRRP_PRIORITY|VRRP_INTERFACE)=|^[[:space:]]*(#|$)' "$5" | tr -d '\r'
  } > "$_tmp"
  chmod 600 "$_tmp"
  mv "$_tmp" "$ENV_FILE" || die "Cannot create .env"
}

# ── init ──────────────────────────────────────────────────────────────────────
cmd_init() {
  section "New installation"
  protect_env

  while :; do
    ask "Number of nodes: 1 (standalone) or 3 (high availability)" "1"
    case "$REPLY" in 1|3) NODES=$REPLY; break ;; esac
    err "Answer 1 or 3"
  done

  DETECTED=$(local_addresses | awk 'NR == 1 { print $2 }')
  USED=" "
  i=1
  while [ "$i" -le "$NODES" ]; do
    [ "$i" -eq 1 ] && info "Node 1 is this machine."
    while :; do
      ask "Node $i name" "crispy-node0$i"
      valid_name "$REPLY" || { err "Letters, digits and dashes only"; continue; }
      case "$USED" in *" n:$REPLY "*) err "Name already used"; continue ;; esac
      eval "NAME$i=\$REPLY"; USED="$USED n:$REPLY "; break
    done
    while :; do
      if [ "$i" -eq 1 ]; then ask "Node 1 IP address" "$DETECTED"; else ask "Node $i IP address" ""; fi
      valid_ip "$REPLY" || { err "Invalid IPv4 address"; continue; }
      case "$USED" in *" i:$REPLY "*) err "Address already used"; continue ;; esac
      if [ "$i" -eq 1 ] && [ -z "$(interface_of "$REPLY")" ]; then
        err "This address is not configured on this machine. Local addresses:"
        local_addresses | awk '{ print "     " $2 " (" $1 ")" }'
        continue
      fi
      eval "IP$i=\$REPLY"; USED="$USED i:$REPLY "; break
    done
    i=$((i + 1))
  done
  INTERFACE=$(interface_of "$IP1")

  section "First administrator (local account, emergency access)"
  info "The password below is temporary: it is changed at first sign-in, where the"
  info "two-step verification (authenticator app) is also set up."
  while :; do
    ask "Administrator e-mail" ""
    printf '%s\n' "$REPLY" | grep -Eq "^[^[:space:]@'\"]+@[^[:space:]@'\"]+\$" && break
    err "Invalid e-mail address"
  done
  ADMIN_EMAIL=$REPLY
  GENERATED_PASSWORD=""
  while :; do
    ask_secret "Temporary password (12 characters minimum, empty = generate)"
    if [ -z "$REPLY" ]; then GENERATED_PASSWORD=$(random_hex 10); ADMIN_PASSWORD=$GENERATED_PASSWORD; break; fi
    case "$REPLY" in *\'*) err "The single quote is not allowed"; continue ;; esac
    [ "${#REPLY}" -ge 12 ] || { err "Too short"; continue; }
    ADMIN_PASSWORD=$REPLY
    ask_secret "Repeat the password"
    [ "$REPLY" = "$ADMIN_PASSWORD" ] && break
    err "The two passwords differ"
  done

  section "Access"
  while :; do
    ask "Public URL, e.g. https://portal.example.com (empty = set later)" ""
    printf '%s\n' "$REPLY" | grep -Eq "^\$|^https?://[^[:space:]'\"\$]+\$" && break
    err "The URL must start with http:// or https://"
  done
  BASE_URL=$REPLY

  VIP=""; PREFIX=""; VRID=""
  if [ "$NODES" -eq 3 ]; then
    info "1) Virtual IP managed on the nodes (keepalived)"
    info "2) External load balancer (nothing to install on the nodes)"
    while :; do
      ask "Single entry point" "1"
      case "$REPLY" in 1|2) break ;; esac
      err "Answer 1 or 2"
    done
    if [ "$REPLY" = "1" ]; then
      while :; do
        ask "Virtual IP address (must be unused)" ""
        valid_ip "$REPLY" || { err "Invalid IPv4 address"; continue; }
        case "$USED" in *" i:$REPLY "*) err "This is a node address"; continue ;; esac
        VIP=$REPLY; break
      done
      while :; do
        ask "Network prefix length of the virtual IP" "$(prefix_of "$IP1")"
        valid_number "$REPLY" 8 32 && break
        err "Number between 8 and 32"
      done
      PREFIX=$REPLY
      while :; do
        ask "VRRP router id (unique on this network segment)" "51"
        valid_number "$REPLY" 1 255 && break
        err "Number between 1 and 255"
      done
      VRID=$REPLY
    fi
  fi

  CLUSTER="$NAME1=http://$IP1:2380"; HOSTS="$IP1:2379"
  if [ "$NODES" -eq 3 ]; then
    CLUSTER="$CLUSTER,$NAME2=http://$IP2:2380,$NAME3=http://$IP3:2380"
    HOSTS="$HOSTS,$IP2:2379,$IP3:2379"
  fi

  SHARED=$(mktemp "$PROJECT_DIR/.env.shared.XXXXXX") || die "Cannot write in $PROJECT_DIR"
  TMP_FILES="$TMP_FILES $SHARED"
  {
    echo "SESSION_SECRET=$(random_hex 32)"
    echo "APP_SECRET_KEY=$(random_hex 32)"
    echo "ADMIN_BOOTSTRAP_EMAIL=$ADMIN_EMAIL"
    echo "ADMIN_BOOTSTRAP_PASSWORD='$ADMIN_PASSWORD'"
    echo "NODE_ENV=production"
    [ -n "$BASE_URL" ] && echo "APP_BASE_URL=$BASE_URL"
    i=1
    while [ "$i" -le "$NODES" ]; do
      eval "echo \"NODE${i}_NAME=\$NAME$i\""
      eval "echo \"NODE${i}_IP=\$IP$i\""
      i=$((i + 1))
    done
    if [ -n "$VIP" ]; then
      echo "VIP_IP=$VIP"
      echo "VIP_PREFIX=$PREFIX"
      echo "VRRP_ROUTER_ID=$VRID"
      echo "VRRP_AUTH_PASS=$(random_hex 4)"
    fi
    echo "POSTGRES_DB=dashboard"
    echo "POSTGRES_USER=dashboard"
    echo "POSTGRES_PASSWORD=$(random_hex 24)"
    echo "POSTGRES_REPL_PASSWORD=$(random_hex 24)"
    echo "POSTGRES_SUPERUSER_PASSWORD=$(random_hex 24)"
    echo "PATRONI_SCOPE=crispy-portal-cluster"
    echo "ETCD_INITIAL_CLUSTER_STATE=new"
    echo "ETCD_INITIAL_CLUSTER=$CLUSTER"
    echo "PATRONI_ETCD3_HOSTS=$HOSTS"
  } > "$SHARED"

  PRIORITY=""; [ -n "$VIP" ] && PRIORITY=101
  write_env "$NAME1" "$IP1" "$PRIORITY" "$INTERFACE" "$SHARED"
  ok ".env created for $NAME1"
  if [ "$NODES" -eq 3 ]; then
    rm -f "$CLUSTER_FILE"
    (umask 077; cp "$SHARED" "$CLUSTER_FILE") || die "Cannot create cluster.env"
    chmod 600 "$CLUSTER_FILE"
    ok "cluster.env created for the other nodes"
  fi

  if [ -n "$GENERATED_PASSWORD" ]; then
    section "Temporary administrator password (also stored in .env)"
    printf '   %s\n' "$GENERATED_PASSWORD"
  fi

  section "Next steps"
  if [ "$NODES" -eq 3 ]; then
    # cluster.env is readable by root only: a copy readable by the account
    # that runs scp, never by the others (umask 077), deleted afterwards
    info "1. Copy cluster.env to nodes 2 and 3 (it contains every secret):"
    info "     (umask 077; sudo cat $CLUSTER_FILE > ~/cluster.env)"
    info "     scp ~/cluster.env user@$IP2:    and    scp ~/cluster.env user@$IP3:"
    info "2. On each of them, install with that file:"
    info "     curl -fsSL https://crispyportal.com/install.sh | sudo sh -s -- --join ~/cluster.env"
    info "   or, from the archive:  sudo sh ops/install.sh join ~/cluster.env"
    info "3. On every node:    sudo sh ops/install.sh start"
    [ -n "$VIP" ] && info "4. On every node:    sudo sh ops/install.sh vip"
    info "Then delete every copy: rm ~/cluster.env on the 3 nodes, and sudo rm $CLUSTER_FILE"
  else
    info "Run: sudo sh ops/install.sh start"
  fi
}

# ── join ──────────────────────────────────────────────────────────────────────
cmd_join() {
  FILE="${1:-}"
  [ -n "$FILE" ] || die "Usage: sudo sh ops/install.sh join cluster.env"
  case "$FILE" in /*) ;; *) [ -f "$FILE" ] || FILE="$PROJECT_DIR/$FILE" ;; esac
  [ -f "$FILE" ] || die "File not found: $1"
  for key in SESSION_SECRET APP_SECRET_KEY POSTGRES_PASSWORD ETCD_INITIAL_CLUSTER PATRONI_ETCD3_HOSTS NODE1_IP NODE2_IP NODE3_IP; do
    [ -n "$(env_get "$key" "$FILE")" ] || die "$key missing — is this the cluster.env created by node 1?"
  done

  section "Joining the cluster"
  FOUND=0
  for i in 1 2 3; do
    ip=$(env_get "NODE${i}_IP" "$FILE")
    if [ -n "$(interface_of "$ip")" ]; then
      FOUND=$((FOUND + 1)); NUM=$i; MY_IP=$ip
    fi
  done
  if [ "$FOUND" -eq 0 ]; then
    err "None of the cluster addresses is configured on this machine. Local addresses:"
    local_addresses | awk '{ print "     " $2 " (" $1 ")" }'
    die "Check the addresses given to node 1"
  fi
  [ "$FOUND" -eq 1 ] || die "Several cluster addresses are on this machine — cannot tell which node it is"
  MY_NAME=$(env_get "NODE${NUM}_NAME" "$FILE")
  ok "This machine is node $NUM: $MY_NAME ($MY_IP)"

  protect_env
  PRIORITY=""; [ -n "$(env_get VIP_IP "$FILE")" ] && PRIORITY=$((102 - NUM))
  write_env "$MY_NAME" "$MY_IP" "$PRIORITY" "$(interface_of "$MY_IP")" "$FILE"
  ok ".env created"
  info "Next: sudo sh ops/install.sh start"
  info "Then delete the copy: rm $(basename "$FILE")"
}

# ── Docker access ─────────────────────────────────────────────────────────────
DOCKER=""
use_docker() {
  [ -n "$DOCKER" ] && return 0
  command -v docker >/dev/null 2>&1 || return 1
  if docker info >/dev/null 2>&1; then DOCKER="docker"; return 0; fi
  [ "$(id -u)" -eq 0 ] && return 1
  confirm "Docker requires root privileges. Run docker commands with sudo?" || return 1
  sudo docker info >/dev/null 2>&1 || return 1
  DOCKER="sudo docker"
}

# ── check ─────────────────────────────────────────────────────────────────────
cmd_check() {
  need_env
  ERRORS=0
  fail() { err "$1"; ERRORS=$((ERRORS + 1)); }

  section "Configuration"
  sh ops/check-env.sh "$ENV_FILE" || fail "Fix .env (see above)"
  MY_IP=$(env_get NODE_IP)
  if [ -n "$(interface_of "$MY_IP")" ]; then ok "NODE_IP $MY_IP belongs to this machine"
  else fail "NODE_IP $MY_IP is not configured on this machine"; fi

  section "Processor"
  CPU_MISSING=$(missing_cpu_features)
  if [ -z "$CPU_MISSING" ]; then ok "Processor suitable"
  else fail "$CPU_MSG $CPU_MISSING"; info "$CPU_HINT"; fi

  section "Docker"
  RUNNING=""
  if use_docker && $DOCKER compose version >/dev/null 2>&1; then
    ok "Docker and Compose v2 available"
    RUNNING=$($DOCKER compose ps -q 2>/dev/null)
    PROJECT=$(env_get COMPOSE_PROJECT_NAME); PROJECT=${PROJECT:-crispy}
    VOLUMES=$($DOCKER volume ls -q 2>/dev/null | grep "^${PROJECT}_" || true)
    if [ -z "$RUNNING" ] && [ -n "$VOLUMES" ]; then
      # shellcheck disable=SC2086,SC2116  # echo joins the names on one line
      warn "Data from a previous installation exists: $(echo $VOLUMES)"
      info "After a failed first deployment or a new configuration, see docs/install-cluster.md"
      info "(\"If a first deployment fails\") before starting."
    fi
  else
    fail "Docker or Compose v2 not usable"
  fi

  section "Ports"
  if [ -n "$RUNNING" ]; then
    info "The stack is already running: port check skipped"
  elif ! command -v ss >/dev/null 2>&1; then
    warn "\"ss\" not available: port check skipped"
  else
    LISTEN=$(ss -ltnH 2>/dev/null | awk '{ print $4 }')
    for port in $PORTS; do
      if printf '%s\n' "$LISTEN" | grep -Eq "^(0\.0\.0\.0|\*|\[::\]|$(printf '%s' "$MY_IP" | sed 's/\./\\./g')):${port}\$"; then
        fail "Port $port already in use — find the program with: sudo ss -ltnp 'sport = :$port'"
      else
        ok "Port $port free"
      fi
    done
  fi

  section "Network"
  for ip in $(node_ips); do
    [ "$ip" = "$MY_IP" ] && continue
    if ping -c 1 -W 2 "$ip" >/dev/null 2>&1; then ok "$(node_name_of "$ip") ($ip) answers ping"
    else warn "$(node_name_of "$ip") ($ip) does not answer ping (powered off, wrong address or ICMP blocked)"; fi
  done
  VIP=$(env_get VIP_IP)
  if [ -n "$VIP" ] && [ -z "$(interface_of "$VIP")" ]; then
    if ping -c 1 -W 2 "$VIP" >/dev/null 2>&1; then
      warn "Virtual IP $VIP already answers: expected if the cluster is running, otherwise the address is taken"
    else
      ok "Virtual IP $VIP does not answer yet"
    fi
  fi

  section "Disk"
  FREE_KB=$(df -Pk "$PROJECT_DIR" | awk 'NR == 2 { print $4 }')
  if [ "${FREE_KB:-0}" -lt 5242880 ]; then warn "Less than 5 GB free"
  else ok "Free disk space sufficient"; fi

  echo ""
  if [ "$ERRORS" -gt 0 ]; then err "$ERRORS problem(s) to fix before starting"; return 1; fi
  ok "Ready to start"
}

# ── status / start ────────────────────────────────────────────────────────────
http_get() { curl -s --max-time 3 "$1" 2>/dev/null; }

# Sets SUMMARY, WAITING and returns 0 when every node is ready
probe() {
  TOTAL=0; ETCD=0; APP=0; WAITING=""
  MY_IP=$(env_get NODE_IP)
  CLUSTER_JSON=$(http_get "http://$MY_IP:8008/cluster")
  MEMBERS=0; LEADER=no
  for ip in $(node_ips); do
    TOTAL=$((TOTAL + 1)); missing=""
    if http_get "http://$ip:2379/health" | grep -q '"health" *: *"true"'; then ETCD=$((ETCD + 1)); else missing="etcd"; fi
    if printf '%s' "$CLUSTER_JSON" | grep -Eq "\"host\" *: *\"$(printf '%s' "$ip" | sed 's/\./\\./g')\""; then
      MEMBERS=$((MEMBERS + 1))
    else missing="$missing database"; fi
    if http_get "http://$ip:3000/healthz" | grep -q '"ok" *: *true'; then APP=$((APP + 1)); else missing="$missing application"; fi
    # shellcheck disable=SC2086,SC2116  # echo joins the words on one line
    [ -n "$missing" ] && WAITING="$WAITING
     $(node_name_of "$ip") ($ip): waiting for $(echo $missing)"
  done
  # Name the database leader (any node), so it is not read as "this node is the
  # leader". Each member is one {...} object of Patroni's /cluster answer, with
  # "name" and "role" before its nested "tags", so splitting on braces keeps
  # them on one line.
  LEADER_NAME=$(printf '%s' "$CLUSTER_JSON" | tr '{' '\n' | tr '}' '\n' |
    grep -E '"role" *: *"(standby_)?leader"' |
    sed -n 's/.*"name" *: *"\([^"]*\)".*/\1/p' | head -n 1)
  printf '%s' "$CLUSTER_JSON" | grep -Eq '"role" *: *"(standby_)?leader"' && LEADER=yes
  if [ "$LEADER" = yes ]; then LEADER_TEXT=${LEADER_NAME:-found}; else LEADER_TEXT=none; fi
  SUMMARY="etcd $ETCD/$TOTAL · database $MEMBERS/$TOTAL (leader: $LEADER_TEXT) · application $APP/$TOTAL"
  [ "$TOTAL" -gt 0 ] && [ "$ETCD" -eq "$TOTAL" ] && [ "$MEMBERS" -eq "$TOTAL" ] &&
    [ "$APP" -eq "$TOTAL" ] && [ "$LEADER" = yes ]
}

cmd_status() {
  need_env
  if probe; then ok "$SUMMARY"; return 0; fi
  warn "$SUMMARY$WAITING"
  return 2
}

# How many times Docker restarted this node's application container
app_restarts() {
  _id=$($DOCKER compose ps -aq app 2>/dev/null | head -n 1)
  _n=""
  [ -n "$_id" ] && _n=$($DOCKER inspect -f '{{.RestartCount}}' "$_id" 2>/dev/null)
  echo "${_n:-0}"
}

cmd_start() {
  need_env
  use_docker || die "Docker not usable"
  cmd_check || die "Start cancelled"
  section "Starting the stack"
  # HAProxy runs unprivileged: its mounted files must be readable by everyone
  chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh
  info "The images are downloaded and built on this server. The first time, this takes"
  info "several minutes, and 20 minutes or more on a slow disk: let it run."
  $DOCKER compose up -d --build || die "docker compose failed — see the messages above"

  section "Waiting for the nodes"
  if [ "$(node_ips | wc -l)" -gt 1 ]; then
    info "Start the other nodes whenever you like: this one waits for them."
  fi
  info "Ctrl-C is safe: the stack keeps running (check later: sudo sh ops/install.sh status)."
  LAST=""; ELAPSED=0; NEXT_NOTE=60
  RESTARTS_BEFORE=$(app_restarts)
  while :; do
    if probe; then echo ""; ok "$SUMMARY"; ok "Crispy Portal is ready"; break; fi
    if [ "$SUMMARY$WAITING" != "$LAST" ]; then
      LAST="$SUMMARY$WAITING"
      printf '\n   %s%s\n' "$SUMMARY" "$WAITING"
    elif [ "$ELAPSED" -ge "$NEXT_NOTE" ]; then
      info "still waiting ($((ELAPSED / 60)) min)"
    fi
    [ "$ELAPSED" -lt "$NEXT_NOTE" ] || NEXT_NOTE=$((NEXT_NOTE + 60))
    # The application waits for the database as long as needed, without stopping.
    # If it stops again and again, it refuses to start (configuration, database
    # migration): waiting longer changes nothing, its message says why.
    if [ $(($(app_restarts) - RESTARTS_BEFORE)) -ge 3 ]; then
      echo ""
      err "The application stops each time it starts. Its last messages:"
      # Without control characters: they could hide a part of the message
      $DOCKER compose logs --no-log-prefix --tail=40 app 2>&1 | LC_ALL=C tr -d '\000-\010\013-\037\177'
      echo ""
      info "Fix the cause (often a value of $ENV_FILE), then: sudo sh ops/install.sh start"
      return 1
    fi
    if [ "$ELAPSED" -ge "$WAIT_TIMEOUT" ]; then
      echo ""
      warn "Not complete after ${WAIT_TIMEOUT}s. The stack keeps running and nodes join automatically."
      info "If a started node stays silent, check the firewall between the nodes:"
      info "ports $PORTS (TCP). Logs: sudo docker compose logs app haproxy patroni etcd"
      return 2
    fi
    sleep "$WAIT_INTERVAL"; ELAPSED=$((ELAPSED + WAIT_INTERVAL + 1))
  done
  if [ -n "$(env_get VIP_IP)" ]; then info "Virtual IP: run sudo sh ops/install.sh vip on every node"; fi
}

# ── vip ───────────────────────────────────────────────────────────────────────
render_keepalived() {
  PEERS=""
  for ip in $(node_ips); do
    [ "$ip" = "$MY_IP" ] || PEERS="$PEERS        $ip\\n"
  done
  awk -v router="crispy_$(env_get NODE_NAME | tr '-' '_')" -v itf="$ITF" -v vrid="$VRID" \
      -v prio="$PRIO" -v nodeip="$MY_IP" -v pass="$1" -v vip="$VIP" -v prefix="$PREFIX" -v peers="$PEERS" '
    /^#/ { print; next }
    /^@PEERS@$/ { sub(/\n$/, "", peers); print peers; next }
    { gsub(/@ROUTER_NAME@/, router); gsub(/@INTERFACE@/, itf); gsub(/@VRID@/, vrid)
      gsub(/@PRIORITY@/, prio); gsub(/@NODE_IP@/, nodeip); gsub(/@AUTH_PASS@/, pass)
      gsub(/@VIP_IP@/, vip); gsub(/@VIP_PREFIX@/, prefix); print }
  ' ha/keepalived.conf
}

cmd_vip() {
  PRINT_ONLY=0
  case "${1:-}" in --print-only) PRINT_ONLY=1 ;; "") ;; *) die "Usage: sudo sh ops/install.sh vip [--print-only]" ;; esac
  need_env
  VIP=$(env_get VIP_IP)
  [ -n "$VIP" ] || die "No VIP_IP in .env (external load balancer or standalone): nothing to configure"
  MY_IP=$(env_get NODE_IP)
  PREFIX=$(env_get VIP_PREFIX); PREFIX=${PREFIX:-24}
  VRID=$(env_get VRRP_ROUTER_ID); VRID=${VRID:-51}
  PRIO=$(env_get VRRP_PRIORITY)
  ITF=$(env_get VRRP_INTERFACE); [ -n "$ITF" ] || ITF=$(interface_of "$MY_IP")
  PASS=$(env_get VRRP_AUTH_PASS)

  valid_ip "$VIP" || die "VIP_IP is not a valid address"
  valid_ip "$MY_IP" || die "NODE_IP is not a valid address"
  valid_number "$PREFIX" 8 32 || die "VIP_PREFIX must be between 8 and 32"
  valid_number "$VRID" 1 255 || die "VRRP_ROUTER_ID must be between 1 and 255"
  valid_number "$PRIO" 1 254 || die "VRRP_PRIORITY missing or invalid (101, 100, 99)"
  [ -n "$ITF" ] || die "Cannot detect the network interface: set VRRP_INTERFACE in .env"
  printf '%s\n' "$ITF" | grep -Eq '^[A-Za-z0-9_.@-]+$' || die "Invalid VRRP_INTERFACE"
  printf '%s\n' "$PASS" | grep -Eq '^[A-Za-z0-9]{8}$' ||
    die "VRRP_AUTH_PASS must be 8 letters or digits, identical on all nodes (generate once: openssl rand -hex 4)"
  [ "$(node_ips | wc -l)" -gt 1 ] || die "Only one node declared: a virtual IP needs a cluster"
  node_ips | grep -qx "$MY_IP" || die "NODE_IP is not one of NODE1_IP … NODE3_IP"

  if [ "$PRINT_ONLY" -eq 1 ]; then
    render_keepalived "$PASS"
    echo ""
    info "Nothing was changed. To apply it manually, as root:"
    info "  apt-get install -y keepalived curl"
    info "  useradd -r -M -s /usr/sbin/nologin keepalived_script"
    info "  save the text above as $KEEPALIVED_CONF (mode 600)"
    info "  systemctl enable keepalived && systemctl restart keepalived"
  info "  systemctl status keepalived   (\"keepalived -t\" is unreliable with script_user on 2.2.x)"
    return 0
  fi

  section "keepalived configuration for $(env_get NODE_NAME)"
  render_keepalived "********" | grep -v '^#'
  SUDO=""; [ "$(id -u)" -eq 0 ] || SUDO="sudo"
  section "Actions requiring root"
  info "1. install the packages keepalived and curl if missing (apt-get)"
  info "2. create the unprivileged account keepalived_script if missing"
  info "3. write $KEEPALIVED_CONF (an existing file is kept as a copy)"
  info "4. check the syntax, then enable and restart keepalived"
  info "Apply the same version on all nodes: mixing configurations can leave the IP on several nodes."
  confirm "Apply these actions now?" || { warn "Nothing changed. Manual method: sudo sh ops/install.sh vip --print-only"; return 0; }

  if ! command -v keepalived >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
    command -v apt-get >/dev/null 2>&1 || die "Install keepalived and curl with your package manager, then run again"
    $SUDO apt-get install -y keepalived curl || die "Package installation failed"
  fi
  if ! id keepalived_script >/dev/null 2>&1; then
    $SUDO useradd -r -M -s /usr/sbin/nologin keepalived_script || die "Cannot create keepalived_script"
  fi
  NEW=$(mktemp "$PROJECT_DIR/.keepalived.XXXXXX") || die "Cannot create a temporary file"
  TMP_FILES="$TMP_FILES $NEW"
  render_keepalived "$PASS" > "$NEW"
  # Syntax check on a copy, before the live file is touched. The copy runs the
  # check script as root: with another account, "keepalived -t" of some versions
  # (2.2.7 for example) terminates itself with SIGTERM. Nothing is executed.
  TEST=$(mktemp "$PROJECT_DIR/.keepalived.XXXXXX") || die "Cannot create a temporary file"
  TMP_FILES="$TMP_FILES $TEST"
  sed 's/^\([[:space:]]*script_user\) keepalived_script$/\1 root/' "$NEW" > "$TEST"
  $SUDO keepalived -t -f "$TEST"
  RC=$?
  if [ "$RC" -ne 0 ]; then
    err "keepalived configuration test failed (exit status $RC)"
    $SUDO keepalived -v 2>&1 | head -1
    die "Nothing was written to $KEEPALIVED_CONF, service not restarted"
  fi
  BACKUP=""
  if $SUDO test -f "$KEEPALIVED_CONF"; then
    BACKUP="$KEEPALIVED_CONF.bak.$(date +%Y%m%d_%H%M%S)"
    $SUDO cp -p "$KEEPALIVED_CONF" "$BACKUP" || die "Cannot back up the existing configuration"
    info "Previous configuration saved as $BACKUP"
  fi
  $SUDO install -m 600 "$NEW" "$KEEPALIVED_CONF" || die "Cannot write $KEEPALIVED_CONF"
  # shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
  $SUDO systemctl enable keepalived && $SUDO systemctl restart keepalived || die "Cannot start keepalived: journalctl -u keepalived"
  ok "keepalived started"
  sleep "$WAIT_INTERVAL"
  $SUDO systemctl is-active --quiet keepalived || die "keepalived stopped after starting: journalctl -u keepalived"
  if [ -n "$(interface_of "$VIP")" ]; then ok "This node currently holds $VIP"
  else info "This node does not hold $VIP: exactly one node must (ip -br a show $ITF)"; fi
}

# ── firewall ──────────────────────────────────────────────────────────────────
FW_SCRIPT=/usr/local/sbin/crispy-firewall
FW_UNIT=/etc/systemd/system/crispy-firewall.service

cmd_firewall() {
  REMOVE=0; FW_YES=0
  case "${1:-}" in
    --remove) REMOVE=1 ;;
    --yes) FW_YES=1 ;;   # same actions, no question (install.sh, after an update)
    "") ;;
    *) die "Usage: sudo sh ops/install.sh firewall [--remove|--yes]" ;;
  esac
  SUDO=""; [ "$(id -u)" -eq 0 ] || SUDO="sudo"

  if [ "$REMOVE" -eq 1 ]; then
    confirm "Remove the firewall rules and their service? The cluster ports become reachable from the whole network." \
      || { warn "Nothing changed"; return 0; }
    $SUDO systemctl disable --now crispy-firewall 2>/dev/null || true
    $SUDO rm -f "$FW_UNIT" "$FW_SCRIPT"
    $SUDO systemctl daemon-reload
    ok "Firewall rules and service removed"
    return 0
  fi

  need_env
  MY_IP=$(env_get NODE_IP)
  valid_ip "$MY_IP" || die "NODE_IP is not a valid address"
  node_ips | grep -qx "$MY_IP" || die "NODE_IP is not one of NODE1_IP … NODE3_IP"
  ALLOWED=$(node_ips)
  VIP=$(env_get VIP_IP); [ -z "$VIP" ] || ALLOWED="$ALLOWED $VIP"
  for src in $(env_get FIREWALL_ALLOW | tr ',' ' '); do
    valid_cidr "$src" || die "FIREWALL_ALLOW: invalid address or network \"$src\" (e.g. 192.168.50.20 or 192.168.60.0/24)"
    ALLOWED="$ALLOWED $src"
  done
  # shellcheck disable=SC2086  # split the list on spaces on purpose
  ALLOWED=$(printf '%s\n' $ALLOWED | awk '!seen[$0]++' | tr '\n' ' ' | sed 's/ $//')
  command -v systemctl >/dev/null 2>&1 || die "systemd is required for the service (systemctl not found)"
  $SUDO sh -c 'command -v iptables' >/dev/null 2>&1 || die "iptables not found (it comes with Docker): is Docker installed?"

  section "Firewall for $(env_get NODE_NAME) ($MY_IP)"
  info "Ports 2379, 2380, 8008, 5432, 3000 will only accept:"
  for src in $ALLOWED; do info "  $src"; done
  info "Ports 80/443 stay open to everyone."
  section "Actions requiring root"
  info "1. write $FW_SCRIPT (the rules)"
  info "2. write $FW_UNIT (applies them at every boot, after Docker)"
  info "3. enable the service and apply the rules now"
  info "Run it on every node, and again after changing NODEx_IP, VIP_IP or FIREWALL_ALLOW."
  if [ "$FW_YES" -eq 0 ]; then
    confirm "Apply these actions now?" || { warn "Nothing changed"; return 0; }
  fi

  NEW=$(mktemp "$PROJECT_DIR/.firewall.XXXXXX") || die "Cannot create a temporary file"
  TMP_FILES="$TMP_FILES $NEW"
  sed -e "s|@NODE_IP@|$MY_IP|g" -e "s|@ALLOWED@|$ALLOWED|g" ha/crispy-firewall.sh > "$NEW"
  UNIT=$(mktemp "$PROJECT_DIR/.firewall.XXXXXX") || die "Cannot create a temporary file"
  TMP_FILES="$TMP_FILES $UNIT"
  cat > "$UNIT" <<UNIT_EOF
[Unit]
Description=Crispy Portal firewall (cluster ports reserved to the nodes)
# Docker creates the DOCKER-USER chain at startup; restart together with it
After=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$FW_SCRIPT apply
# Reload = apply again: the new rules replace the old ones without a gap
ExecReload=$FW_SCRIPT apply
ExecStop=$FW_SCRIPT remove

[Install]
WantedBy=docker.service
UNIT_EOF
  $SUDO install -m 755 "$NEW" "$FW_SCRIPT" || die "Cannot write $FW_SCRIPT"
  $SUDO install -m 644 "$UNIT" "$FW_UNIT" || die "Cannot write $FW_UNIT"
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable crispy-firewall >/dev/null 2>&1 || die "Cannot enable the service"
  # Already running: "reload" applies the new rules in place ("restart" would
  # remove them first, leaving the ports open for a moment)
  $SUDO systemctl reload-or-restart crispy-firewall || die "Rules not applied: journalctl -u crispy-firewall"
  ok "Firewall active (check: sudo $FW_SCRIPT status)"
}

# ── Dispatch ──────────────────────────────────────────────────────────────────
case "${1:-}" in
  init)   cmd_init ;;
  join)   cmd_join "${2:-}" ;;
  check)  cmd_check ;;
  start)  cmd_start ;;
  status) cmd_status ;;
  vip)    cmd_vip "${2:-}" ;;
  firewall) cmd_firewall "${2:-}" ;;
  *)      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; [ -z "${1:-}" ] || exit 1 ;;
esac
