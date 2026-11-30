#!/bin/sh
# crispy-firewall — written by "ops/install.sh firewall"; do not edit: change
# .env (NODEx_IP, VIP_IP, FIREWALL_ALLOW) and run that command again.
#
# Docker publishes the cluster ports on this node's address and bypasses
# ufw/INPUT: the only place to filter them is the DOCKER-USER chain.
# Ports 2379, 2380 (etcd), 8008 (Patroni), 5432 (PostgreSQL) and 3000 (app)
# addressed to @NODE_IP@ only accept new connections from the sources below.
# Ports 80/443 are not concerned. Traffic between this node's containers
# (Docker bridges) is not concerned either.
#
# Usage: crispy-firewall apply | remove | status
set -eu

NODE_IP="@NODE_IP@"
ALLOWED="@ALLOWED@"
PORTS="2379,2380,8008,5432,3000"
CHAIN="CRISPY-FW"

hook() {   # hook -I|-C|-D : the DOCKER-USER rule sending these connections to $CHAIN
  iptables "$1" DOCKER-USER -p tcp -m multiport --dports "$PORTS" \
    -m conntrack --ctstate NEW --ctorigdst "$NODE_IP" -j "$CHAIN"
}

remove() {
  while hook -D 2>/dev/null; do :; done
  iptables -F "$CHAIN" 2>/dev/null || true
  iptables -X "$CHAIN" 2>/dev/null || true
}

apply() {
  iptables -n -L DOCKER-USER >/dev/null 2>&1 \
    || { echo "crispy-firewall: no DOCKER-USER chain — is Docker running?" >&2; exit 1; }
  # Build the chain completely before hooking it: no window with a half rule set
  iptables -N "$CHAIN" 2>/dev/null || iptables -F "$CHAIN"
  iptables -A "$CHAIN" -i docker0 -j RETURN
  iptables -A "$CHAIN" -i br-+ -j RETURN
  for src in $ALLOWED; do
    iptables -A "$CHAIN" -s "$src" -j RETURN
  done
  iptables -A "$CHAIN" -j DROP
  hook -C 2>/dev/null || hook -I
}

case "${1:-apply}" in
  apply)  apply ;;
  remove) remove ;;
  status) iptables -n -v -L "$CHAIN" ;;
  *) echo "Usage: crispy-firewall apply | remove | status" >&2; exit 2 ;;
esac
