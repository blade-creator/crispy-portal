#!/bin/sh
# ops/admin.sh — Recover the access to the administration, from any node.
#
#   ops/admin.sh list                    accounts and their state
#   ops/admin.sh unlock EMAIL            remove a lock after too many failures
#   ops/admin.sh reset-otp EMAIL         OTP is set up again at the next sign-in
#   ops/admin.sh reset-password EMAIL    prints a temporary password
#   ops/admin.sh https-redirect off      HTTP access again (redirect and HSTS off)
set -eu
cd "$(cd "$(dirname "$0")/.." && pwd)"
exec sudo docker compose exec -T app node src/cli-admin.js "$@"
