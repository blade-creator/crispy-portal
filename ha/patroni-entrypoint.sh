#!/bin/sh
set -e

# Substitute dynamic variables into the Patroni template.
# Other variables (scope, restapi, etcd3, postgresql) are passed
# directly via Docker's PATRONI_* env vars.
cp /etc/patroni/patroni.yml.template /tmp/patroni.yml
sed -i "s|\${POSTGRES_PASSWORD}|${POSTGRES_PASSWORD}|g"       /tmp/patroni.yml
sed -i "s|\${POSTGRES_REPL_PASSWORD}|${POSTGRES_REPL_PASSWORD}|g" /tmp/patroni.yml

exec patroni /tmp/patroni.yml
