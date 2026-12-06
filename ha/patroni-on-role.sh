#!/bin/sh
# Patroni callback (postgresql.callbacks in patroni.yml.template), run when
# PostgreSQL starts (on_start) and when this node's role changes
# (on_role_change). Patroni passes: $1 = action, $2 = role, $3 = scope.
#
# Role: settles, on the leader, the privileges of the application account
# (POSTGRES_USER, "dashboard" by default) on clusters created by older
# versions. Today: removes CREATEDB, which the application never needed
# (new clusters never get it, see bootstrap.users). The change is replicated
# to the other nodes like any other. Runs again at each start: it only acts
# when something is left to change.
#
# Adding a privilege fix: add its check and its ALTER ROLE below; keep it
# idempotent (no change when already applied).
#
# Patroni does not wait for callbacks and ignores their exit code: this script
# waits for PostgreSQL itself, and its messages go to the container logs.

ROLE="$2"
case "$ROLE" in master|primary) ;; *) exit 0 ;; esac   # "master" up to Patroni 3

OWNER="${POSTGRES_USER:-dashboard}"
SUPERUSER="${PATRONI_SUPERUSER_USERNAME:-postgres}"

# Local socket, trusted for local connections (pg_hba "local all all trust").
# The SQL is read from stdin so that psql replaces :'owner' (a quoted literal)
# and :"owner" (a quoted identifier): any role name is safe, nothing is pasted
# into the SQL by the shell. (psql does not replace variables in -c.)
sql() { printf '%s\n' "$1" | psql -h /var/run/postgresql -U "$SUPERUSER" -d postgres -v owner="$OWNER" -tA -q; }

# PostgreSQL may still be starting or promoting: up to 2 minutes
i=0
until [ "$(sql 'SELECT NOT pg_is_in_recovery();' 2>/dev/null)" = "t" ]; do
  i=$((i + 1))
  [ "$i" -le 60 ] || { echo "on-role: PostgreSQL not writable, privileges not checked"; exit 0; }
  sleep 2
done

if [ "$(sql "SELECT rolcreatedb FROM pg_roles WHERE rolname = :'owner';")" = "t" ]; then
  if sql 'ALTER ROLE :"owner" NOCREATEDB;' >/dev/null; then
    echo "on-role: CREATEDB removed from role $OWNER (not needed by the application)"
  else
    echo "on-role: could not remove CREATEDB from role $OWNER"
  fi
fi
