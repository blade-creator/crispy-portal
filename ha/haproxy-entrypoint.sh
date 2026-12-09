#!/bin/sh
# NODE_IP and NODE1..3_IP come from the container environment (docker-compose.yml)
# shellcheck disable=SC2153
set -e

cp /usr/local/etc/haproxy/haproxy.cfg.template /tmp/haproxy.cfg

# NODE1 is always present
sed -i "s|\${NODE1_IP}|${NODE1_IP}|g" /tmp/haproxy.cfg

# NODE2 — remove lines if not set or identical to NODE1
if [ -n "${NODE2_IP}" ] && [ "${NODE2_IP}" != "${NODE1_IP}" ]; then
  sed -i "s|\${NODE2_IP}|${NODE2_IP}|g" /tmp/haproxy.cfg
else
  # shellcheck disable=SC2016  # the literal placeholder of the template
  sed -i '/\${NODE2_IP}/d' /tmp/haproxy.cfg
fi

# NODE3 — remove lines if not set
if [ -n "${NODE3_IP}" ] && [ "${NODE3_IP}" != "${NODE1_IP}" ]; then
  sed -i "s|\${NODE3_IP}|${NODE3_IP}|g" /tmp/haproxy.cfg
else
  # shellcheck disable=SC2016  # the literal placeholder of the template
  sed -i '/\${NODE3_IP}/d' /tmp/haproxy.cfg
fi

# This node's app is already the "local" server: drop its duplicate by address
SELF=$(printf '%s' "${NODE_IP}" | sed 's/\./\\./g')
if [ -n "$SELF" ]; then
  sed -i "/^ *server node[123]  *${SELF}:3000 /d" /tmp/haproxy.cfg
fi

# The application writes the certificate at its first start (self-signed until
# one is uploaded); it starts right after this container
if [ ! -s /certs/portal.pem ]; then
  echo "haproxy-entrypoint: waiting for the certificate (written by the app container)"
  while [ ! -s /certs/portal.pem ]; do sleep 1; done
fi

exec haproxy -f /tmp/haproxy.cfg "$@"
