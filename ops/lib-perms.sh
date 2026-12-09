# shellcheck shell=sh
# ops/lib-perms.sh — shared by the ops scripts (sourced, not run).
#
# Root runs the scripts of the installation (update, nightly backup, sudo): no
# other account may change them, nor swap the folder through one of its
# parents. A folder is safe when it and every parent belong to root and only
# root can write to them; a root folder with the sticky bit (/tmp) is safe too,
# since nobody can rename what root put there. Prints the first unsafe folder
# (the nearest existing one when DIR does not exist yet). Used by ops/doctor.sh and
# ops/install-cron.sh; install.sh, published alone, keeps its own copy: keep
# both in step.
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
