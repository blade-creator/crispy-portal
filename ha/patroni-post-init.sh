#!/bin/bash
set -e

# Executed ONCE by Patroni after cluster initialisation (initdb + roles),
# only on the node that bootstraps the cluster. Replicas receive the database
# via streaming replication — nothing to do on their side.
#
# $1 = superuser connection URL provided by Patroni (auth via PGPASSFILE).
#
# initdb only creates the "postgres" database; the application needs its own.
# This script creates it (idempotent) and ensures the owner role exists.

CONN="$1"
DB="${POSTGRES_DB:-dashboard}"
OWNER="${POSTGRES_USER:-dashboard}"
PW="${POSTGRES_PASSWORD}"

# Application role (normally created by bootstrap.users — safety guard)
if [[ "$(psql "$CONN" -tAc "SELECT 1 FROM pg_roles WHERE rolname='${OWNER}'")" != "1" ]]; then
  psql "$CONN" -c "CREATE ROLE \"${OWNER}\" LOGIN CREATEDB PASSWORD '${PW}'"
  echo "post_init: role ${OWNER} created"
fi

# Application database (absent after initdb)
if [[ "$(psql "$CONN" -tAc "SELECT 1 FROM pg_database WHERE datname='${DB}'")" != "1" ]]; then
  psql "$CONN" -c "CREATE DATABASE \"${DB}\" OWNER \"${OWNER}\""
  echo "post_init: database ${DB} created (owner: ${OWNER})"
else
  echo "post_init: database ${DB} already exists"
fi
