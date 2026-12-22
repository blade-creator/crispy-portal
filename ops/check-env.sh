#!/bin/sh
# ops/check-env.sh — Offline lint of a .env file before docker compose up.
# Usage: ops/check-env.sh [.env]
# Returns 0 if OK, 1 if errors detected.
set -u

ENV_FILE="${1:-.env}"
ERRORS=0
WARNINGS=0

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; NC='\033[0m'
ok()   { printf "${GREEN}✅ %s${NC}\n" "$1"; }
warn() { printf "${YELLOW}⚠  %s${NC}\n" "$1"; WARNINGS=$((WARNINGS+1)); }
err()  { printf "${RED}✘  %s${NC}\n" "$1"; ERRORS=$((ERRORS+1)); }

echo ""
echo "=== Checking .env file: ${ENV_FILE} ==="
echo ""

if [ ! -f "$ENV_FILE" ]; then
  err ".env not found: ${ENV_FILE}"
  err "  → Create it: cp .env.example .env"
  exit 1
fi

# ── Malformed lines (not a comment, not KEY=value) ────────────────────────────
BAD=$(grep -v '^#' "$ENV_FILE" | grep -v '^$' | grep -v '^[A-Za-z_][A-Za-z0-9_]*=' || true)
if [ -n "$BAD" ]; then
  err "Malformed lines detected (not a comment and not KEY=value format):"
  echo "$BAD" | while IFS= read -r line; do printf "  → %s\n" "$line"; done
  err "  Add # before comment lines or fix the format"
fi

# ── Invisible characters ──────────────────────────────────────────────────────
# A Backspace or an arrow key stored in a value: it looks right on the screen,
# but the application refuses it. Only the names are shown, never the values.
# Tabs and the CR of Windows line ends are left alone.
HIDDEN=$(tr -d '\t\r' < "$ENV_FILE" | LC_ALL=C grep '^[A-Za-z_][A-Za-z0-9_]*=.*[[:cntrl:]]' | cut -d= -f1 || true)
for key in $HIDDEN; do
  err "${key} contains invisible characters (Backspace or arrow key?) — type the whole line again"
done

# ── Duplicate keys ────────────────────────────────────────────────────────────
DUPS=$(grep -v '^#' "$ENV_FILE" | grep -v '^$' | cut -d= -f1 | sort | uniq -d || true)
if [ -n "$DUPS" ]; then
  for key in $DUPS; do
    err "Duplicate key: ${key}"
  done
fi

# Load values by reading the file, never by sourcing it: "." searches PATH for a
# name without "/" (so ".env" silently killed the script), and a value holding
# $, spaces or parentheses must not be interpreted by the shell.
CR=$(printf '\r')
while IFS= read -r line || [ -n "$line" ]; do
  line=${line%"$CR"}
  case "$line" in [A-Za-z_]*=*) ;; *) continue ;; esac
  key=${line%%=*}; val=${line#*=}
  case "$key" in *[!A-Za-z0-9_]*) continue ;; esac
  # Keys that would change how this script itself runs are not loaded: a PATH
  # line in .env would make it run other programs than the system's
  case "$key" in
    PATH|HOME|SHELL|IFS|ENV|BASH_ENV|CDPATH|PS4|LD_*|DYLD_*) continue ;;
  esac
  case "$val" in
    \"*\") val=${val#\"}; val=${val%\"} ;;
    \'*\') val=${val#\'}; val=${val%\'} ;;
    *) val=${val%% #*} ;;   # inline comment, as Docker Compose does
  esac
  export "$key=$val"
done < "$ENV_FILE"

# ── Unreplaced CHANGE_ME placeholders ────────────────────────────────────────
for key in SESSION_SECRET APP_SECRET_KEY POSTGRES_PASSWORD POSTGRES_REPL_PASSWORD POSTGRES_SUPERUSER_PASSWORD; do
  val=$(printenv "$key" 2>/dev/null || true)
  if echo "$val" | grep -qi 'CHANGE_ME\|change_me\|your[-_]secret\|placeholder'; then
    err "${key} contains a placeholder value — generate with: openssl rand -hex 32"
  fi
done

# ── SESSION_SECRET ────────────────────────────────────────────────────────────
SS=$(printenv SESSION_SECRET 2>/dev/null || true)
if [ -z "$SS" ]; then
  err "SESSION_SECRET missing"
elif [ "${#SS}" -lt 32 ]; then
  err "SESSION_SECRET too short (${#SS} chars, min 32) — openssl rand -hex 32"
elif [ "${#SS}" -lt 64 ]; then
  warn "SESSION_SECRET < 64 hex chars — recommended: openssl rand -hex 32 (produces 64 chars)"
else
  ok "SESSION_SECRET (${#SS} chars)"
fi

# ── APP_SECRET_KEY ────────────────────────────────────────────────────────────
AK=$(printenv APP_SECRET_KEY 2>/dev/null || true)
if [ -z "$AK" ]; then
  err "APP_SECRET_KEY missing"
elif [ "${#AK}" -lt 32 ]; then
  err "APP_SECRET_KEY too short (${#AK} chars, min 32) — openssl rand -hex 32"
elif [ "${#AK}" -lt 64 ]; then
  warn "APP_SECRET_KEY < 64 hex chars — recommended: openssl rand -hex 32 (produces 64 chars)"
else
  ok "APP_SECRET_KEY (${#AK} chars)"
fi

if [ -n "$SS" ] && [ -n "$AK" ] && [ "$SS" = "$AK" ]; then
  err "SESSION_SECRET and APP_SECRET_KEY are identical — they must be different"
fi

# ── ADMIN_BOOTSTRAP_EMAIL ─────────────────────────────────────────────────────
EMAIL=$(printenv ADMIN_BOOTSTRAP_EMAIL 2>/dev/null || true)
if [ -n "$EMAIL" ]; then
  if ! echo "$EMAIL" | grep -q '@'; then
    err "ADMIN_BOOTSTRAP_EMAIL '${EMAIL}' is not a valid email address"
  else
    ok "ADMIN_BOOTSTRAP_EMAIL (${EMAIL})"
  fi
fi

# ── APP_BASE_URL (optional) ───────────────────────────────────────────────────
URL=$(printenv APP_BASE_URL 2>/dev/null || true)
if [ -n "$URL" ]; then
  if printf '%s\n' "$URL" | LC_ALL=C grep -Eq '^https?://[^[:space:][:cntrl:]/]+(/[^[:space:][:cntrl:]]*)?$'; then
    ok "APP_BASE_URL=${URL}"
  else
    err "APP_BASE_URL is not a valid URL — e.g. https://portal.example.com"
  fi
fi

# ── NODE_IP / NODE_NAME ───────────────────────────────────────────────────────
NIP=$(printenv NODE_IP 2>/dev/null || true)
NNAME=$(printenv NODE_NAME 2>/dev/null || true)
if [ -z "$NIP" ]; then
  err "NODE_IP not set — set to the VM's primary IP (ip a)"
else
  ok "NODE_IP=${NIP}"
fi
if [ -z "$NNAME" ]; then
  err "NODE_NAME not set — e.g. pg-node1"
else
  ok "NODE_NAME=${NNAME}"
fi

# ── ETCD_INITIAL_CLUSTER ──────────────────────────────────────────────────────
EIC=$(printenv ETCD_INITIAL_CLUSTER 2>/dev/null || true)
if [ -z "$EIC" ]; then
  err "ETCD_INITIAL_CLUSTER not set — e.g. pg-node1=http://192.168.1.11:2380"
else
  ok "ETCD_INITIAL_CLUSTER=${EIC}"
fi

# ── PATRONI_ETCD3_HOSTS ───────────────────────────────────────────────────────
PEH=$(printenv PATRONI_ETCD3_HOSTS 2>/dev/null || true)
if [ -z "$PEH" ]; then
  err "PATRONI_ETCD3_HOSTS not set — e.g. 192.168.1.11:2379"
else
  ok "PATRONI_ETCD3_HOSTS=${PEH}"
fi

# ── Postgres passwords ────────────────────────────────────────────────────────
for key in POSTGRES_PASSWORD POSTGRES_REPL_PASSWORD POSTGRES_SUPERUSER_PASSWORD; do
  val=$(printenv "$key" 2>/dev/null || true)
  if [ -z "$val" ]; then
    err "${key} not set"
  elif [ "${#val}" -lt 12 ]; then
    warn "${key} < 12 chars — recommend a longer password"
  else
    ok "${key} (${#val} chars)"
  fi
done

# ── Patroni passwords (optional: default to the POSTGRES_* values) ───────────
PRP=$(printenv PATRONI_REPLICATION_PASSWORD 2>/dev/null || true)
PGRP=$(printenv POSTGRES_REPL_PASSWORD 2>/dev/null || true)
if [ -n "$PRP" ] && [ "$PRP" != "$PGRP" ]; then
  err "PATRONI_REPLICATION_PASSWORD differs from POSTGRES_REPL_PASSWORD — replicas could not connect"
fi

# ── Node consistency (names and addresses must match everywhere) ─────────────
has_item() { case ",$1," in *",$2,"*) return 0 ;; esac; return 1; }
count_items() { printf '%s\n' "$1" | tr ',' '\n' | grep -c . ; }
CLUSTER=$(printf '%s' "$EIC" | tr -d ' ')
HOSTS=$(printf '%s' "$PEH" | tr -d " '\"[]")
NODES=0; SELF=0; BEFORE=$ERRORS

if [ -n "$NNAME" ] && [ -n "$NIP" ] && [ -n "$CLUSTER" ]; then
  has_item "$CLUSTER" "${NNAME}=http://${NIP}:2380" ||
    err "ETCD_INITIAL_CLUSTER has no entry '${NNAME}=http://${NIP}:2380' (this node) — check spelling"
fi
for i in 1 2 3; do
  name=$(printenv "NODE${i}_NAME" 2>/dev/null || true)
  ip=$(printenv "NODE${i}_IP" 2>/dev/null || true)
  [ -n "$ip" ] || continue
  NODES=$((NODES+1))
  if [ "$ip" = "$NIP" ]; then
    SELF=1
    if [ -n "$name" ] && [ "$name" != "$NNAME" ]; then
      err "NODE_NAME='${NNAME}' but NODE${i}_NAME='${name}' has the same address ${ip}"
    fi
  fi
  if [ -n "$name" ] && [ -n "$CLUSTER" ]; then
    has_item "$CLUSTER" "${name}=http://${ip}:2380" ||
      err "ETCD_INITIAL_CLUSTER has no entry '${name}=http://${ip}:2380' (from NODE${i}_NAME / NODE${i}_IP)"
  fi
  if [ -n "$HOSTS" ]; then
    has_item "$HOSTS" "${ip}:2379" || err "PATRONI_ETCD3_HOSTS has no entry '${ip}:2379' (from NODE${i}_IP)"
  fi
done
if [ "$NODES" -gt 0 ]; then
  [ "$SELF" -eq 1 ] || err "NODE_IP=${NIP} matches none of NODE1_IP … NODE3_IP"
  [ -z "$CLUSTER" ] || [ "$(count_items "$CLUSTER")" -eq "$NODES" ] ||
    err "ETCD_INITIAL_CLUSTER must list exactly ${NODES} node(s)"
  [ -z "$HOSTS" ] || [ "$(count_items "$HOSTS")" -eq "$NODES" ] ||
    err "PATRONI_ETCD3_HOSTS must list exactly ${NODES} host(s)"
  [ "$ERRORS" -ne "$BEFORE" ] || ok "Node names and addresses are consistent (${NODES} node(s))"
fi

# ── Characters that break the database URL or the configuration templates ────
unsafe() { case "$1" in *[\ /\?\#%\|\&\\\$\"\']*) return 0 ;; *) return 1 ;; esac; }
for key in POSTGRES_PASSWORD POSTGRES_REPL_PASSWORD; do
  val=$(printenv "$key" 2>/dev/null || true)
  if unsafe "$val"; then
    err "${key} contains one of: space / ? # % | & \\ \$ or a quote — use letters and digits (openssl rand -hex 24)"
  fi
done

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
if [ "$ERRORS" -gt 0 ]; then
  printf "${RED}=== %d error(s) — fix before running docker compose up ===${NC}\n" "$ERRORS"
  exit 1
elif [ "$WARNINGS" -gt 0 ]; then
  printf "${YELLOW}=== OK with %d warning(s) ===${NC}\n" "$WARNINGS"
  exit 0
else
  printf '%b\n' "${GREEN}=== .env valid ✅ ===${NC}"
  exit 0
fi
