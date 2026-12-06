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
NEXT="CRISPY-FW-NEXT"   # built aside during "apply", then renamed to $CHAIN

hook() {   # hook <chain> : puts first in DOCKER-USER the rule sending these connections to <chain>
  iptables -I DOCKER-USER -p tcp -m multiport --dports "$PORTS" \
    -m conntrack --ctstate NEW --ctorigdst "$NODE_IP" -j "$1"
}

# Deletes every DOCKER-USER rule that jumps to <chain>, whatever its other
# options: an older rule (another NODE_IP, older version) is removed as well
unhook() {
  iptables -S DOCKER-USER 2>/dev/null | grep -- "-j $1\$" | sed 's/^-A /-D /' | while read -r rule; do
    # shellcheck disable=SC2086  # the rule is split into iptables arguments on purpose
    iptables $rule
  done
}

drop_chain() {
  unhook "$1"
  iptables -F "$1" 2>/dev/null || true
  iptables -X "$1" 2>/dev/null || true
}

remove() {
  drop_chain "$NEXT"
  drop_chain "$CHAIN"
}

# The new rules never replace the live ones in place: flushing the live chain
# would let everything through until it is filled again. Instead:
#   1. build the complete new chain under another name;
#   2. hook it first in DOCKER-USER (new and old rules are both active: a
#      connection must pass both, so nothing is let through by mistake);
#   3. unhook and delete the old chain;
#   4. rename the new chain (the hook follows the rename).
apply() {
  iptables -n -L DOCKER-USER >/dev/null 2>&1 \
    || { echo "crispy-firewall: no DOCKER-USER chain — is Docker running?" >&2; exit 1; }
  drop_chain "$NEXT"   # left over by an interrupted run
  iptables -N "$NEXT"
  iptables -A "$NEXT" -i docker0 -j RETURN
  iptables -A "$NEXT" -i br-+ -j RETURN
  for src in $ALLOWED; do
    iptables -A "$NEXT" -s "$src" -j RETURN
  done
  iptables -A "$NEXT" -j DROP
  hook "$NEXT"
  drop_chain "$CHAIN"
  iptables -E "$NEXT" "$CHAIN"
}

case "${1:-apply}" in
  apply)  apply ;;
  remove) remove ;;
  status) iptables -n -v -L "$CHAIN" ;;
  *) echo "Usage: crispy-firewall apply | remove | status" >&2; exit 2 ;;
esac
