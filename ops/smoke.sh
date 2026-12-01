#!/bin/sh
# ops/smoke.sh — Quick smoke tests against a running stack.
# Used by ops/update.sh and by CI.
# Usage: ops/smoke.sh [http://HOST] (default: http://localhost)
# Returns 0 on PASS, 1 on FAIL.
set -u

BASE="${1:-http://localhost}"
PASS=0; FAIL=0

GREEN='\033[0;32m'; RED='\033[0;31m'; NC='\033[0m'
pass() { printf "${GREEN}✅ %s${NC}\n" "$1"; PASS=$((PASS+1)); }
fail() { printf "${RED}✘  %s${NC}\n" "$1"; FAIL=$((FAIL+1)); }

echo ""
echo "=== Smoke tests → ${BASE} ==="
echo ""

# /healthz
CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "${BASE}/healthz" 2>/dev/null)
[ "$CODE" = "200" ] && pass "/healthz → 200" || fail "/healthz → ${CODE} (expected 200)"

# /readyz
CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "${BASE}/readyz" 2>/dev/null)
[ "$CODE" = "200" ] && pass "/readyz → 200 (DB reachable)" || fail "/readyz → ${CODE} (DB unreachable)"

# /version
CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "${BASE}/version" 2>/dev/null)
[ "$CODE" = "200" ] || [ "$CODE" = "302" ] && pass "/version → ${CODE}" || fail "/version → ${CODE}"

# Login page served (HTML)
# (-f: an HTML error page, such as a 503 from HAProxy, does not count)
# -L -k: follow the HTTPS redirect, whatever the certificate
BODY=$(curl -sfkL --max-time 5 "${BASE}/" 2>/dev/null)
echo "$BODY" | grep -qi 'html' && pass "/ → HTML served" || fail "/ → HTML not received"

# /api/* without auth → 401
CODE=$(curl -skL -o /dev/null -w "%{http_code}" --max-time 5 "${BASE}/api/apps" 2>/dev/null)
[ "$CODE" = "401" ] && pass "/api/apps unauthenticated → 401" || fail "/api/apps → ${CODE} (expected 401)"

echo ""
if [ "$FAIL" -gt 0 ]; then
  printf "${RED}=== FAIL: %d test(s) failed out of %d ===${NC}\n" "$FAIL" "$((PASS+FAIL))"
  exit 1
else
  printf "${GREEN}=== PASS: all %d tests OK ===${NC}\n" "$PASS"
  exit 0
fi
