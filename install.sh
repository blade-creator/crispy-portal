#!/bin/sh
# install.sh — Install or update Crispy Portal with one command.
#
#   curl -fsSL https://crispyportal.com/install.sh | sudo sh
#   curl -fsSL https://crispyportal.com/install.sh | sudo sh -s -- --version 1.13.0
#
# Or in two steps, to read the script first:
#   curl -fsSLO https://crispyportal.com/install.sh
#   less install.sh
#   sudo sh install.sh
#
# Options:
#   --dir DIR         installation folder (default /opt/crispy-portal/crispy)
#   --version X.Y.Z   version to install (default: the latest release)
#   --join FILE       new node of a cluster: cluster.env created by the first node
#   --force           allow installing again the same or an older version
#   --yes             answer yes to the confirmations (updates without a terminal)
#
# ── How it works (for contributors) ───────────────────────────────────────────
# This file is published with each GitHub Release (release.yml), next to the
# archive. crispyportal.com/install.sh redirects to the latest one. It is
# deliberately one self-contained POSIX sh file that people can read before
# running: it downloads and checks the release, then hands over to the scripts
# of the release itself (ops/install.sh, ops/update.sh, ops/backup.sh…).
#
# 1. Finds the installation folder: --dir, else /etc/crispy-portal.conf, else
#    the current folder (or its "crispy" subfolder) when it holds an
#    installation, else /opt/crispy-portal/crispy. The folder used is written
#    to /etc/crispy-portal.conf, so the next run finds it by itself.
# 2. Picks the version (--version or the latest release), downloads
#    crispy-portal-X.Y.Z.tar.gz and its .sha256 into the folder's parent (kept,
#    as docs/updating.md asks), and refuses an archive whose fingerprint differs.
# 3. Checks that Docker has the free space to build (check_docker_space), then:
#    no .env in the folder → new installation: extracts the archive, then runs
#    ops/install.sh init (or join), start, and vip / firewall for a cluster.
#    A .env → update:
#    - one server: restore point, new files, then ops/update.sh (backup, build,
#      scan, deploy, automatic rollback);
#    - cluster: this node only, following docs/updating.md. Replicas first; on
#      the leader, only once both replicas run the new version, after moving
#      the leader role to one of them. Restore point, new files, backup (from
#      the leader), build, restart, then waits until the node is back.
#    From the moment the new files are in place until the node is checked, a
#    marker (.crispy-update in the folder) says that the update is not
#    finished: if a step fails, the next run starts it again instead of
#    reporting "already installed".
#
# The whole script is in main(), called on the last line: a download cut in the
# middle (curl | sh) runs nothing.
set -u

REPO="${CRISPY_REPO:-blade-creator/crispy-portal}"
CONF=/etc/crispy-portal.conf
DEFAULT_DIR=/opt/crispy-portal/crispy

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()      { printf "${GREEN}✅ %s${NC}\n" "$1"; }
warn()    { printf "${YELLOW}⚠  %s${NC}\n" "$1"; }
err()     { printf "${RED}✘  %s${NC}\n" "$1"; }
info()    { printf "${CYAN}   %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }
die()     { err "$1"; exit 1; }

# ── Questions ─────────────────────────────────────────────────────────────────
# With "curl | sh" the script itself arrives on stdin: answers are read from
# the terminal (/dev/tty), and the scripts of the release get it as stdin too.
TTY=/dev/tty
has_tty() { [ -r "$TTY" ] && (: < "$TTY") 2>/dev/null; }

# (clean_typed, has_control and read_typed: same code in ops/install.sh. Change both.)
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

# confirm "Question" → true only on "yes" (or with --yes)
confirm() {
  [ "$AUTO_YES" -eq 1 ] && { info "$1 yes (--yes)"; return 0; }
  has_tty || die "No terminal to answer \"$1\": run again with --yes, or from a terminal"
  read_typed "$1 [yes/NO]: " < "$TTY" || return 1
  [ "$REPLY" = "yes" ]
}

# ask "Question" "default" → REPLY
ask() {
  has_tty || { REPLY="$2"; return 0; }
  while :; do
    read_typed "$1 [$2]: " < "$TTY" || REPLY=""
    has_control "$REPLY" || break
    err "$CONTROL_MSG"
  done
  [ -n "$REPLY" ] || REPLY="$2"
}

# Runs a script of the release from the installation folder, with the terminal
run_tty() {
  if has_tty; then (cd "$DIR" && "$@" < "$TTY"); else (cd "$DIR" && "$@"); fi
}

# ── Small helpers ─────────────────────────────────────────────────────────────
# env_get KEY — value of KEY=value in the installation's .env (read, never sourced)
env_get() {
  _v=$(grep "^$1=" "$DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r')
  case "$_v" in \"*\") _v=${_v#\"}; _v=${_v%\"} ;; \'*\') _v=${_v#\'}; _v=${_v%\'} ;; *) _v=${_v%% #*} ;; esac
  printf '%s' "$_v"
}

# X.Y.Z → a number that compares like the version
version_number() { printf '%s\n' "$1" | awk -F. '{ printf "%d\n", $1 * 1000000 + $2 * 1000 + $3 }'; }
valid_version() { printf '%s\n' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; }

# Version of an installation folder (backend/package.json), empty if unknown
folder_version() {
  sed -n 's/^  "version": "\([0-9.]*\)",$/\1/p' "$1/backend/package.json" 2>/dev/null | head -1
}

# Version answered by the application of a node (port 3000, reserved to the nodes)
node_version() {
  # Plain HTTP on purpose: port 3000 is the application itself, on the private
  # network between the nodes, without TLS (HTTPS is served by HAProxy)
  curl -s --max-time 5 "http://$1:3000/api/system/version" 2>/dev/null |  # NOSONAR
    sed -n 's/.*"version" *: *"\([0-9.]*\)".*/\1/p'
}

is_installation() { [ -f "$1/docker-compose.yml" ] && [ -f "$1/ops/install.sh" ]; }

# heartbeat "Task" & → a line every 15 seconds, for a command that shows nothing.
# Stops by itself if this script is interrupted (Ctrl-C does not reach a
# background process of sh).
heartbeat() {
  _t=0
  while sleep 15 >/dev/null 2>&1 && kill -0 $$ 2>/dev/null; do
    _t=$((_t + 15)); info "$1: still running (${_t} s)"
  done
}

# Processor level needed by the application: same function as in
# ops/lib-cpu.sh, which explains it (install.sh is published alone): keep both
# in step.
missing_cpu_features() {
  case "$(uname -m)" in x86_64|amd64) ;; *) return 0 ;; esac
  _flags=$(sed -n 's/^flags[[:space:]]*: *//p' "${CPUINFO:-/proc/cpuinfo}" 2>/dev/null | head -n 1)
  [ -n "$_flags" ] || return 0   # unreadable: not a reason to refuse
  _missing=""
  for _f in cx16 lahf_lm popcnt sse4_1 sse4_2 ssse3; do
    case " $_flags " in *" $_f "*) ;; *) _missing="$_missing $_f" ;; esac
  done
  printf '%s' "${_missing# }"
}
CPU_MSG="This processor is too old for Crispy Portal (x86-64-v2 needed), missing:"
CPU_HINT="Virtual machine? Choose a newer processor type in its settings, then stop and start it. See https://github.com/blade-creator/crispy-portal/blob/main/docs/requirements.md#processor"

# Docker's documented method: download the script, then run it. Not "curl | sh":
# a connection that drops would run the part already received.
# Its fingerprint is not checked, on purpose: Docker publishes none and changes
# the script about every month; a frozen copy would miss new distributions.
install_docker() {
  _get=$(mktemp -d) || die "Cannot create a temporary folder"
  CLEANUP="$CLEANUP $_get"
  curl --proto '=https' --tlsv1.2 -fsSL https://get.docker.com -o "$_get/get-docker.sh" ||
    { err "Docker's script could not be downloaded: nothing was run"; return 1; }
  # </dev/null: with "curl … | sh", the standard input is the rest of this script
  sh "$_get/get-docker.sh" </dev/null
}

# ── 1. Prerequisites ──────────────────────────────────────────────────────────
check_prerequisites() {
  section "Prerequisites"
  [ "$(id -u)" -eq 0 ] || die "Run as root: curl -fsSL <address> | sudo sh"
  for cmd in curl tar sha256sum gzip awk sed grep; do
    command -v "$cmd" >/dev/null 2>&1 || die "\"$cmd\" is missing: install it, then run again"
  done
  # First of all: useless to install Docker or to touch a working portal
  _cpu=$(missing_cpu_features)
  if [ -n "$_cpu" ]; then
    err "$CPU_MSG $_cpu"
    info "$CPU_HINT"
    die "Nothing changed"
  fi
  if ! command -v docker >/dev/null 2>&1; then
    warn "Docker is not installed."
    info "It can be installed now with Docker's official script (https://get.docker.com)."
    if confirm "Install Docker now?"; then
      info "Docker's script hides the progress of the packages: a few minutes without detail are normal."
      heartbeat "Docker installation" & _beat=$!
      install_docker; _rc=$?
      kill "$_beat" 2>/dev/null; wait "$_beat" 2>/dev/null
      [ "$_rc" -eq 0 ] || die "Docker installation failed"
    else
      info "Install it with:  curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh"
      die "Docker is required"
    fi
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing (\"docker compose\"): https://docs.docker.com/compose/install/"
  docker info >/dev/null 2>&1 || die "Docker does not answer: systemctl start docker"
  # The scripts of the release call "sudo docker …"; a server used only as root
  # may not have sudo: a stand-in that runs the command as is (we are root)
  if ! command -v sudo >/dev/null 2>&1; then
    _shim=$(mktemp -d) || die "Cannot create a temporary folder"
    CLEANUP="$CLEANUP $_shim"
    printf '#!/bin/sh\nexec "$@"\n' > "$_shim/sudo" && chmod 755 "$_shim/sudo"
    PATH="$_shim:$PATH"; export PATH
  fi
  ok "curl, tar, Docker and Compose v2 available"
}

# ── 2. Installation folder ────────────────────────────────────────────────────
find_folder() {
  if [ -n "$OPT_DIR" ]; then
    DIR=$OPT_DIR
  elif [ -f "$CONF" ] && _d=$(sed -n 's/^CRISPY_DIR=//p' "$CONF" | tail -1) && [ -n "$_d" ]; then
    DIR=$_d
  elif is_installation "$PWD"; then
    DIR=$PWD
  elif is_installation "$PWD/crispy"; then
    DIR=$PWD/crispy
  else
    DIR=$DEFAULT_DIR
  fi
  case "$DIR" in /*) ;; *) DIR="$PWD/$DIR" ;; esac
  DIR=${DIR%/}
  case "$DIR" in /|/bin|/boot|/dev|/etc|/lib*|/proc|/root|/sbin|/sys|/usr|/var) die "Refusing to install into $DIR" ;; esac
  PARENT=$(dirname "$DIR")
  if [ -f "$DIR/.env" ]; then MODE=update; else MODE=install; fi
  if [ "$MODE" = install ] && [ -d "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ] && ! is_installation "$DIR"; then
    die "$DIR is not empty and is not a Crispy Portal installation: choose another folder with --dir"
  fi
}

remember_folder() {
  (umask 022; printf '# Written by the Crispy Portal install.sh: folder of this installation\nCRISPY_DIR=%s\n' "$DIR" > "$CONF") 2>/dev/null \
    || warn "Could not write $CONF (the next run will need --dir)"
}

# ── 3. Version and download ───────────────────────────────────────────────────
pick_version() {
  if [ -n "$OPT_VERSION" ]; then
    VERSION=${OPT_VERSION#v}
  else
    # The latest release: GitHub redirects /releases/latest to /releases/tag/vX.Y.Z
    _url=$(curl --proto '=https' --tlsv1.2 -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") \
      || die "Cannot reach GitHub to find the latest version"
    VERSION=${_url##*/v}
  fi
  valid_version "$VERSION" || die "Not a version number: $VERSION (expected X.Y.Z)"
  CURRENT=""
  [ "$MODE" = update ] && CURRENT=$(folder_version "$DIR")
}

download() {
  ARCHIVE="crispy-portal-$VERSION.tar.gz"
  BASE="https://github.com/$REPO/releases/download/v$VERSION"
  mkdir -p "$PARENT" || die "Cannot create $PARENT"
  section "Downloading Crispy Portal $VERSION"
  _tmp=$(mktemp -d "$PARENT/.crispy-download.XXXXXX") || die "Cannot write into $PARENT"
  CLEANUP="$CLEANUP $_tmp"
  # --proto =https: a redirection is never followed to plain HTTP
  curl --proto '=https' --tlsv1.2 -fsSL -o "$_tmp/$ARCHIVE" "$BASE/$ARCHIVE" || die "Download failed: $BASE/$ARCHIVE"
  curl --proto '=https' --tlsv1.2 -fsSL -o "$_tmp/$ARCHIVE.sha256" "$BASE/$ARCHIVE.sha256" || die "Download failed: $BASE/$ARCHIVE.sha256"
  # The fingerprint file names the archive: checked where both are
  (cd "$_tmp" && sha256sum -c "$ARCHIVE.sha256" >/dev/null 2>&1) \
    || die "The archive does not match its sha256 fingerprint: nothing was changed"
  ok "Archive checked (sha256)"
  # Every file of the archive must stay inside "crispy/"
  if tar tzf "$_tmp/$ARCHIVE" | grep -qvE '^crispy(/|$)' || tar tzf "$_tmp/$ARCHIVE" | grep -q '\.\./'; then
    die "Unexpected content in the archive: nothing was changed"
  fi
  mv -f "$_tmp/$ARCHIVE" "$_tmp/$ARCHIVE.sha256" "$PARENT/" || die "Cannot write into $PARENT"
  rm -rf "$_tmp"
  ok "Kept in $PARENT/$ARCHIVE (keep the archives of previous versions)"
}

# Root runs the scripts of the installation (update, nightly backup, sudo): no
# other account may change them, nor swap the folder through one of its
# parents. A folder is safe when it and every parent belong to root and only
# root can write to them; a root folder with the sticky bit (/tmp) is safe too,
# since nobody can rename what root put there. Prints the first unsafe folder
# (the nearest existing one when DIR does not exist yet). Same function in
# ops/lib-perms.sh (install.sh is published alone): keep both in step.
unsafe_folder() {
  _p=$1
  while [ ! -e "$_p" ]; do _p=$(dirname "$_p"); done
  _p=$(cd "$_p" && pwd -P) || { echo "$1"; return 0; }
  while :; do
    _st=$(stat -c '%u %a' "$_p" 2>/dev/null) || { echo "$_p"; return 0; }
    _uid=${_st% *}; _mode=${_st#* }
    if [ "$_uid" != 0 ] || { [ $((0$_mode & 022)) -ne 0 ] && [ $((0$_mode & 01000)) -eq 0 ]; }; then
      echo "$_p"; return 0
    fi
    [ "$_p" = / ] && return 1
    _p=$(dirname "$_p")
  done
}

# Help text when the folder is not safe: it is printed, not run
UNSAFE_HELP="see https://github.com/$REPO/blob/main/docs/updating.md#moving-the-installation-to-a-safe-folder"

# The scripts of the folder are run as root (sudo, cron, this script): only
# root may change them. Before 1.14.2 the archive gave write access to the
# group, and an installation made by hand belonged to the account that
# extracted it. Run before any command reads the folder (docker compose reads
# docker-compose.yml and .env), and again after each extraction.
secure_folder() {
  # A parent folder of another account could swap the whole installation:
  # refused before anything is changed, until the installation is moved (the
  # move keeps the data, it needs no new version)
  if _bad=$(unsafe_folder "$(dirname "$DIR")"); then
    die "$_bad can be changed by another account than root, which could then run commands as root through this installation (update, nightly backup). Nothing was changed. Move the installation under a folder of root first, then run this command again: $UNSAFE_HELP"
  fi
  # No link inside: the release has none, and root must not follow one left by
  # another account to a system file when it changes owners and permissions
  [ -L "$DIR" ] && die "$DIR is a symbolic link: give the real folder with --dir"
  _links=$(find "$DIR" -type l -print 2>/dev/null | head -n 5)
  [ -z "$_links" ] || die "Symbolic links in $DIR (the release has none): remove them, then run again:
$_links"
  # shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
  chown -R 0:0 "$DIR" && chmod -R go-w "$DIR" || die "Cannot set the owner and permissions of $DIR"
  # The files holding the secrets are readable by root only: .env and its
  # copies, cluster.env, and the database backups (an older installation may
  # have left them readable by everyone)
  for _f in "$DIR/.env" "$DIR"/.env.bak.* "$DIR/cluster.env"; do
    [ -f "$_f" ] && { chmod 600 "$_f" || die "Cannot protect $_f"; }
  done
  [ -d "$DIR/backups" ] && { chmod -R go-rwx "$DIR/backups" || die "Cannot protect $DIR/backups"; }
  return 0
}

# New files over the folder: .env, backups/ and other local files are kept
extract() {
  mkdir -p "$DIR" || die "Cannot create $DIR"
  tar xzf "$PARENT/$ARCHIVE" -C "$DIR" --strip-components=1 || die "Extraction failed"
  # The scripts of the folder are run as root (sudo, cron): only root may change
  # them. Before 1.14.2 the archive gave write access to the group, and an
  # installation made by hand belonged to the account that extracted it.
  secure_folder
  # HAProxy runs unprivileged: its mounted files must be readable by everyone
  chmod a+r "$DIR/ha/haproxy.cfg" "$DIR/ha/haproxy-entrypoint.sh"
  ok "Files of $VERSION in $DIR"
}

# ── 4a. New installation ──────────────────────────────────────────────────────
new_installation() {
  section "New installation in $DIR"
  [ -L "$DIR" ] && die "$DIR is a symbolic link: give the real folder with --dir"
  _bad=$(unsafe_folder "$DIR") && die "$_bad can be changed by another account than root: the scripts of the portal run as root, so it would get root access. Install under a folder of root (default: /opt/crispy-portal/crispy, --dir to choose)"
  has_tty || die "A new installation asks questions: run it from a terminal"
  check_docker_space
  if [ -n "$OPT_JOIN" ]; then
    JOIN=$OPT_JOIN
  else
    info "1) a single server, or the first node of a cluster of 3"
    info "2) node 2 or 3 of a cluster (needs the cluster.env file created by the first node)"
    ask "This server is" "1"
    JOIN=""
    if [ "$REPLY" = 2 ]; then
      ask "Path of cluster.env" "$PWD/cluster.env"
      JOIN=$REPLY
    fi
  fi
  if [ -n "$JOIN" ]; then
    case "$JOIN" in /*) ;; *) JOIN="$PWD/$JOIN" ;; esac
    [ -f "$JOIN" ] || die "File not found: $JOIN"
  fi
  confirm "Install Crispy Portal $VERSION in $DIR?" || die "Nothing changed"
  download
  extract
  remember_folder
  if [ -n "$JOIN" ]; then run_tty sh ops/install.sh join "$JOIN" || exit 1
  else run_tty sh ops/install.sh init || exit 1; fi
  CLUSTER=0
  [ -n "$(env_get NODE2_IP)" ] && [ "$(env_get NODE2_IP)" != "$(env_get NODE1_IP)" ] && CLUSTER=1
  # start: 0 = ready, 2 = still waiting for other nodes (normal on the first
  # node of a cluster: they join later by themselves), anything else = failure
  # The virtual IP and the firewall are still set up in that case (they do not
  # depend on the other nodes), but the end says the cluster is not complete
  # and the script exits with status 2, not "Done"
  run_tty sh ops/install.sh start; _rc=$?
  case "$_rc" in
    0) ;;
    2) [ "$CLUSTER" -eq 1 ] || die "The server did not become ready: sudo sh ops/doctor.sh in $DIR"
       warn "The cluster is not complete yet: the nodes join by themselves once started." ;;
    *) die "Start failed (see above). Once fixed: cd $DIR && sudo sh ops/install.sh start" ;;
  esac
  if [ "$CLUSTER" -eq 1 ]; then
    if [ -n "$(env_get VIP_IP)" ]; then
      run_tty sh ops/install.sh vip || die "Virtual IP not configured (see above): cd $DIR && sudo sh ops/install.sh vip"
    fi
    run_tty sh ops/install.sh firewall || die "Firewall not applied (see above): cd $DIR && sudo sh ops/install.sh firewall"
  fi
  if [ "$_rc" -eq 2 ]; then
    section "Installed, cluster not complete"
    info "Install and start the other nodes, then check:  cd $DIR && sudo sh ops/install.sh status"
    info "If a started node stays missing, check the ports between the nodes:  sudo sh ops/doctor.sh"
    info "Folder: $DIR (recorded in $CONF)"
    exit 2
  fi
  section "Done"
  info "Folder: $DIR (recorded in $CONF)"
  info "Diagnosis at any time:  cd $DIR && sudo sh ops/doctor.sh"
  info "Update later: run the same command again."
}

# ── 4b. Update ────────────────────────────────────────────────────────────────
# Marker of an update in progress: written once the new files are in place,
# removed once the node is checked. "FROM TO" versions.
MARKER_NAME=.crispy-update
mark_update()   { printf '%s %s\n' "${CURRENT:-unknown}" "$VERSION" > "$DIR/$MARKER_NAME"; }
unmark_update() { rm -f "$DIR/$MARKER_NAME"; }

restore_point() {
  _name="before-update-${CURRENT:-unknown}-to-$VERSION.tar.gz"
  # Resuming an unfinished update: the folder and the images may already be
  # the new ones, so the restore point made by the first attempt is kept
  if [ -f "$DIR/$MARKER_NAME" ]; then
    [ -f "$PARENT/$_name" ] || die "The restore point of the first attempt ($PARENT/$_name) is missing: go back by hand from a backup (sudo sh ops/restore.sh), or remove $DIR/$MARKER_NAME to start over"
    ok "Restore point of the first attempt kept: $PARENT/$_name and images tagged :previous"
    return 0
  fi
  (umask 077; tar czf "$PARENT/$_name" -C "$PARENT" "$(basename "$DIR")") || die "Restore point failed: nothing was changed"
  docker tag crispy-portal:latest crispy-portal:previous 2>/dev/null || true
  docker tag crispy-portal-patroni:latest crispy-portal-patroni:previous 2>/dev/null || true
  ok "Restore point: $PARENT/$_name (contains secrets) and images tagged :previous"
}

rollback_help() {
  err "$1"
  info "To go back to $CURRENT on this node:"
  info "  cd $DIR && sudo docker compose down          # WITHOUT -v"
  info "  cd $PARENT && sudo tar xzf $_name"
  info "  sudo docker tag crispy-portal:previous crispy-portal:latest"
  info "  sudo docker tag crispy-portal-patroni:previous crispy-portal-patroni:latest"
  info "  cd $DIR && sudo docker compose up -d"
  info "Or fix the cause and run this command again: it resumes the update."
  exit 1
}

update_standalone() {
  confirm "Update this server from $CURRENT to $VERSION?" || die "Nothing changed"
  download
  restore_point
  extract
  mark_update
  _args=""; [ "$AUTO_YES" -eq 1 ] && _args="--yes"
  # shellcheck disable=SC2086  # optional argument
  run_tty sh ops/update.sh $_args || rollback_help "The update did not complete (see above)"
  unmark_update
}

# One line per cluster member: "name role state lag", read by Patroni's own Python
members() {
  (cd "$DIR" && docker compose exec -T patroni sh -c \
    'patronictl -c /tmp/patroni.yml list -f json | python3 -c "
import json, sys
for m in json.load(sys.stdin):
    print(m.get(\"Member\"), m.get(\"Role\", \"\").replace(\" \", \"_\"), m.get(\"State\"), m.get(\"Lag in MB\") or 0)
"' 2>/dev/null)
}

# The cluster must be complete and in sync before a node is stopped
cluster_healthy() {
  _m=$(members) || return 1
  [ "$(printf '%s\n' "$_m" | grep -c .)" -eq 3 ] || return 1
  [ "$(printf '%s\n' "$_m" | awk '$2 == "Leader"' | grep -c .)" -eq 1 ] || return 1
  printf '%s\n' "$_m" | awk '$3 != "running" && $3 != "streaming" { bad = 1 } $4 + 0 > 1 { bad = 1 } END { exit bad }'
}

# Waits until this node is back: in the cluster, in sync, application ready
wait_node_back() {
  info "Waiting for this node to come back (up to 10 minutes)…"
  _i=0
  while [ "$_i" -lt 120 ]; do
    if cluster_healthy && printf '%s\n' "$(members)" | grep -q "^$ME " &&
       curl -s --max-time 3 "http://$MY_IP:3000/readyz" | grep -q '"ok" *: *true'; then  # NOSONAR (see node_version)
      return 0
    fi
    _i=$((_i + 1)); sleep 5
  done
  return 1
}

update_cluster_node() {
  ME=$(env_get NODE_NAME); MY_IP=$(env_get NODE_IP)
  section "Cluster: node $ME ($MY_IP)"
  cluster_healthy || die "The cluster is not complete and in sync (patronictl list): fix it before updating a node"
  MY_ROLE=$(printf '%s\n' "$(members)" | awk -v me="$ME" '$1 == me { print $2 }')
  [ -n "$MY_ROLE" ] || die "This node ($ME) is not in the cluster list: check NODE_NAME in .env"

  # Version of each other node, as its application answers
  OTHERS_OLD=""; CANDIDATE=""
  for i in 1 2 3; do
    _ip=$(env_get "NODE${i}_IP")
    # shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
    [ -n "$_ip" ] && [ "$_ip" != "$MY_IP" ] || continue
    _name=$(env_get "NODE${i}_NAME"); _v=$(node_version "$_ip")
    info "$_name ($_ip): ${_v:-version unknown}"
    if [ "$_v" = "$VERSION" ]; then CANDIDATE=${CANDIDATE:-$_name}; else OTHERS_OLD="$OTHERS_OLD $_name"; fi
  done
  info "$ME (this node, $MY_ROLE): $CURRENT"

  if [ "$MY_ROLE" = Leader ]; then
    if [ -n "$OTHERS_OLD" ]; then
      err "This node is the leader: update the replicas first:$OTHERS_OLD"
      info "Run the same command on each of them, then here again."
      exit 1
    fi
    warn "Both replicas run $VERSION: the leader role moves to $CANDIDATE before this node is updated."
    info "Writes stop for a few seconds during the switchover."
    confirm "Move the leader role to $CANDIDATE now?" || die "Nothing changed"
    (cd "$DIR" && docker compose exec -T patroni patronictl -c /tmp/patroni.yml switchover \
      --leader "$ME" --candidate "$CANDIDATE" --force) || die "Switchover failed: nothing else was changed"
    _i=0
    until [ "$(printf '%s\n' "$(members)" | awk -v me="$ME" '$1 == me { print $2 }')" != Leader ] && cluster_healthy; do
      _i=$((_i + 1)); [ "$_i" -le 60 ] || die "The switchover did not settle after 5 minutes: check patronictl list"
      sleep 5
    done
    ok "$CANDIDATE is the leader; this node is now a replica"
  fi

  _vip=$(env_get VIP_IP)
  if [ -n "$_vip" ] && ip -br addr 2>/dev/null | grep -qwF -- "$_vip"; then
    info "This node holds the virtual IP: it moves to another node while this one restarts."
  fi
  confirm "Update this node from $CURRENT to $VERSION (about 5 minutes, the others keep serving)?" || die "Nothing changed"
  download
  restore_point
  extract
  mark_update
  # The backup runs once the new files are in place (the containers and the
  # database are still untouched), so that it is made by the new version's
  # ops/backup.sh, which reads the leader through HAProxy: a replica's own copy
  # can miss the last writes
  section "Backup"
  (cd "$DIR" && sh ops/backup.sh) \
    || die "Backup failed: the node still runs $CURRENT. Fix the cause, then run this command again: it resumes the update"
  run_tty sh ops/check-env.sh .env || rollback_help ".env is not valid for $VERSION"
  [ -n "$(cd "$DIR" && docker compose ps -q)" ] \
    || rollback_help "docker compose ps lists no container: the project name changed (COMPOSE_PROJECT_NAME in .env?)"

  section "Build, then restart"
  # The build date makes Docker apply the Alpine/Debian fixes again instead of
  # reusing an old layer from its cache (same values as ops/update.sh)
  (cd "$DIR" && BUILD_VERSION=$VERSION BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ) BUILD_COMMIT=v$VERSION \
    docker compose build) || rollback_help "Build failed (the node still runs $CURRENT)"
  (cd "$DIR" && docker compose down) || rollback_help "docker compose down failed"
  (cd "$DIR" && docker compose up -d) || rollback_help "docker compose up failed"
  wait_node_back || rollback_help "The node did not come back in the cluster after 10 minutes (docker compose logs --tail=50)"
  unmark_update
  ok "This node runs $VERSION and is back in the cluster"
  refresh_firewall
  next_nodes
}

# The firewall rules script is a copy in /usr/local/sbin: a node that has it
# gets the one of the installed version, with the same allowed addresses
# (.env). The rules are replaced in place, the ports are never open meanwhile.
# Run after each node update, and again when the command is run on a node that
# is already up to date: a refresh that failed is retried that way.
refresh_firewall() {
  [ -x /usr/local/sbin/crispy-firewall ] || return 0
  section "Firewall"
  run_tty sh ops/install.sh firewall --yes \
    || warn "Firewall not re-applied (the previous rules stay in place): run this command again, or cd $DIR && sudo sh ops/install.sh firewall"
}

# What is left to do on the other nodes of the cluster
next_nodes() {
  MY_IP=$(env_get NODE_IP); LEFT=""
  for i in 1 2 3; do
    _ip=$(env_get "NODE${i}_IP")
    # shellcheck disable=SC2015  # the right side runs when either test or command fails, as intended
    [ -n "$_ip" ] && [ "$_ip" != "$MY_IP" ] || continue
    [ "$(node_version "$_ip")" = "$VERSION" ] || LEFT="$LEFT $(env_get "NODE${i}_NAME")"
  done
  section "Next"
  if [ -n "$LEFT" ]; then
    info "Run the same command on:$LEFT (the leader last)."
  else
    ok "All nodes run $VERSION"
    info "Check everything: sudo sh ops/doctor.sh, and the System screen."
  fi
}

update() {
  section "Update of $DIR"
  [ -n "$CURRENT" ] || die "Cannot read the installed version ($DIR/backend/package.json)"
  # An update that stopped half-way: the files are already new, but the
  # containers may not be. It is run again, whatever the version numbers say.
  if [ -f "$DIR/$MARKER_NAME" ]; then
    read -r _from _to < "$DIR/$MARKER_NAME" || true
    warn "The update from ${_from:-?} to ${_to:-?} did not finish on this server: it is run again."
    [ -n "$OPT_VERSION" ] || VERSION=${_to:-$VERSION}
    valid_version "$VERSION" || die "Unreadable $DIR/$MARKER_NAME: remove it, then run again"
    FORCE=1
    [ "$_from" = unknown ] || CURRENT=$_from
  fi
  if [ "$(version_number "$VERSION")" -lt "$(version_number "$CURRENT")" ] && [ "$FORCE" -eq 0 ]; then
    die "$CURRENT is installed: going back to $VERSION needs --force (and may need a database restore)"
  fi
  remember_folder
  N1=$(env_get NODE1_IP); N2=$(env_get NODE2_IP)
  CLUSTER=0; [ -n "$N2" ] && [ "$N2" != "$N1" ] && CLUSTER=1
  if [ "$VERSION" = "$CURRENT" ] && [ "$FORCE" -eq 0 ]; then
    ok "Crispy Portal $CURRENT is already installed here."
    if [ "$CLUSTER" -eq 1 ]; then refresh_firewall; next_nodes; fi
    return 0
  fi
  check_docker_space
  if [ "$CLUSTER" -eq 1 ]; then update_cluster_node; else update_standalone; fi
}

# ── Free space for the build ──────────────────────────────────────────────────
# Each update builds the images next to the old ones, which stay until the
# restart (they are what a rollback uses): Docker needs about the size of the
# current images, plus the temporary downloads (apt, npm). Need = size of the
# images of the portal + 500 MB, or 3 GB when there is none yet (new
# installation). The size counts the shared base layers too, so it errs on the
# safe side. Checked before anything changes, so a full disk stops here
# instead of half-way through the build.
check_docker_space() {
  _root=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)
  [ -d "$_root" ] || _root=/var/lib/docker
  _free_kb=$(df -Pk "$_root" 2>/dev/null | awk 'NR == 2 { print $4 }')
  [ -n "$_free_kb" ] || { warn "Cannot read the free space of $_root: not checked"; return 0; }
  _images=0
  for _img in crispy-portal:latest crispy-portal-patroni:latest; do
    _b=$(docker image inspect -f '{{.Size}}' "$_img" 2>/dev/null) || continue
    _images=$((_images + _b / 1024))
  done
  if [ "$_images" -gt 0 ]; then _need_kb=$((_images + 512000)); else _need_kb=3145728; fi
  _free_mb=$((_free_kb / 1024)); _need_mb=$((_need_kb / 1024))
  if [ "$_free_kb" -lt "$_need_kb" ]; then
    err "Not enough free space for Docker in $_root: ${_free_mb} MB free, about ${_need_mb} MB needed to build the images. Nothing was built or restarted."
    info "Free space with (the data in the volumes is not touched):"
    info "  sudo docker builder prune -af     # build cache"
    info "  sudo docker image prune -f        # images no longer used"
    info "Never docker volume prune nor docker system prune --volumes: they delete the database."
    info "Then run this command again (see docs/troubleshooting.md#no-disk-space-left)."
    exit 1
  fi
  ok "Free space for Docker: ${_free_mb} MB (about ${_need_mb} MB needed)"
}

# ── Main ──────────────────────────────────────────────────────────────────────
main() {
  OPT_DIR=""; OPT_VERSION=""; OPT_JOIN=""; FORCE=0; AUTO_YES=0
  CLEANUP=""
  # shellcheck disable=SC2086  # list of temporary paths created by this script
  trap 'rm -rf $CLEANUP' EXIT
  trap 'exit 130' INT TERM
  while [ $# -gt 0 ]; do
    case "$1" in
      --dir) OPT_DIR=${2:-}; shift ;;
      --version) OPT_VERSION=${2:-}; shift ;;
      --join) OPT_JOIN=${2:-}; shift ;;
      --force) FORCE=1 ;;
      --yes) AUTO_YES=1 ;;
      -h|--help) sed -n '2,17p' "$0" 2>/dev/null || echo "See https://github.com/$REPO"; exit 0 ;;
      *) die "Unknown option: $1 (see --help)" ;;
    esac
    shift
  done

  echo ""
  echo "╔══════════════════════════════════════════════╗"
  echo "║   Crispy Portal — Install or update          ║"
  echo "╚══════════════════════════════════════════════╝"
  check_prerequisites
  find_folder
  pick_version
  if [ "$MODE" = install ]; then
    new_installation
  else
    secure_folder
    update
  fi
}

main "$@"
