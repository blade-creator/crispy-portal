#!/bin/sh
set -e

mkdir -p /var/run/haproxy

cp /usr/local/etc/haproxy/haproxy.cfg.template /tmp/haproxy.cfg

# NODE1 is always present
sed -i "s|\${NODE1_IP}|${NODE1_IP}|g" /tmp/haproxy.cfg

# NODE2 — remove lines if not set or identical to NODE1
if [ -n "${NODE2_IP}" ] && [ "${NODE2_IP}" != "${NODE1_IP}" ]; then
  sed -i "s|\${NODE2_IP}|${NODE2_IP}|g" /tmp/haproxy.cfg
else
  sed -i '/\${NODE2_IP}/d' /tmp/haproxy.cfg
fi

# NODE3 — remove lines if not set
if [ -n "${NODE3_IP}" ] && [ "${NODE3_IP}" != "${NODE1_IP}" ]; then
  sed -i "s|\${NODE3_IP}|${NODE3_IP}|g" /tmp/haproxy.cfg
else
  sed -i '/\${NODE3_IP}/d' /tmp/haproxy.cfg
fi

# This node's app is already the "local" server: drop its duplicate by address
SELF=$(printf '%s' "${NODE_IP}" | sed 's/\./\\./g')
if [ -n "$SELF" ]; then
  sed -i "/^ *server node[123]  *${SELF}:3000 /d" /tmp/haproxy.cfg
fi

exec haproxy -f /tmp/haproxy.cfg "$@"
