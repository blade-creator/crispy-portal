# ops/lib-db.sh — shared by the ops scripts (sourced, not run).
#
# db_write: runs the SQL read on stdin against the application database, on
# whichever node holds the primary. The local PostgreSQL is read-only on a
# replica, so the connection goes through HAProxy, like the application's.
# The credentials are the ones already in the patroni container (from .env).
db_write() {
  sudo docker compose exec -T patroni sh -c '
    PGPASSWORD="$POSTGRES_PASSWORD" PGCONNECT_TIMEOUT=10 exec psql \
      -h haproxy -p 5432 -U "${POSTGRES_USER:-dashboard}" -d "${POSTGRES_DB:-dashboard}" \
      -q -v ON_ERROR_STOP=1' >/dev/null
}

# db_super DATABASE: runs the SQL read on stdin as the PostgreSQL superuser, on
# the primary (through HAProxy), stopping at the first error. Output is kept.
# Further arguments are passed to psql (e.g. --single-transaction).
db_super() {
  _db="$1"; shift
  sudo docker compose exec -T -e PGDATABASE="$_db" patroni sh -c '
    PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" PGCONNECT_TIMEOUT=10 exec psql \
      -h haproxy -p 5432 -U "${PATRONI_SUPERUSER_USERNAME:-postgres}" \
      -q -X -v ON_ERROR_STOP=1 "$@"' sh "$@"
}
