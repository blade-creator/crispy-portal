#!/bin/sh
# ops/scan.sh — CVE scan of Docker images + npm dependency audit.
# Replaces manual CVE mapping: one command → prioritised list for what is deployed.
# Usage: ops/scan.sh [--fail-on-high]
# Returns 0 if the scan is complete and clean (or without --fail-on-high),
#         1 if HIGH/CRITICAL were found and --fail-on-high is set,
#         2 if the scan is incomplete (it must never be read as "clean").
set -u

FAIL_ON_HIGH=0
[ "${1:-}" = "--fail-on-high" ] && FAIL_ON_HIGH=1

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR" || exit 1
. "$PROJECT_DIR/ops/lib-db.sh"

RED='\033[0;31m'; YELLOW='\033[0;33m'; GREEN='\033[0;32m'; CYAN='\033[0;36m'; NC='\033[0m'
section() { printf "\n${CYAN}── %s ──────────────────────────────${NC}\n" "$1"; }
HAS_CRITICAL=0
TOTAL_CRIT=0
TOTAL_HIGH=0
AFFECTED=""
TOTAL_NOFIX_CRIT=0
TOTAL_NOFIX_HIGH=0
COMPONENTS=""
INCOMPLETE=0
incomplete() { printf "${YELLOW}  ⚠  %s${NC}\n" "$1"; INCOMPLETE=1; }

# add_component NAME CRITICAL HIGH NOFIX_CRITICAL NOFIX_HIGH NOFIX_PACKAGES CVE_JSON
# (NAME and PACKAGES are restricted to safe characters: they end up in SQL)
add_component() {
  TOTAL_NOFIX_CRIT=$((TOTAL_NOFIX_CRIT + $4))
  TOTAL_NOFIX_HIGH=$((TOTAL_NOFIX_HIGH + $5))
  ENTRY=$(printf '{"name":"%s","critical":%d,"high":%d,"nofix_critical":%d,"nofix_high":%d,"nofix_packages":"%s","cves":%s}' \
    "$1" "$2" "$3" "$4" "$5" "${6:-}" "${7:-[]}")
  COMPONENTS="${COMPONENTS:+${COMPONENTS},}${ENTRY}"
  if [ "$(($4 + $5))" -gt 0 ]; then
    printf "${YELLOW}  ⚠  NO FIX available yet: %d CRITICAL · %d HIGH (%s)${NC}\n" "$4" "$5" "${6:-?}"
  fi
}

# The reports are read with python3: say so now, not after minutes of scan
if ! command -v python3 >/dev/null 2>&1; then
  printf '%b\n' "${RED}✘  python3 is missing: nothing was scanned${NC}"
  echo "   → sudo apt-get install python3"
  exit 2
fi

# In a cluster, the node holding the virtual IP must stay responsive: the scan
# takes the processor for minutes, and one node is enough (the result is shared)
if holds_vip; then
  printf '%b\n' "${YELLOW}⚠  This node holds the virtual IP: the scan will slow the portal down, and"
  printf '%b\n' "   keepalived may move the virtual IP. Run it on another node instead.${NC}"
  if [ -t 0 ]; then
    printf "Scan on this node anyway? [yes/NO]: "
    read -r ANSWER
    [ "$ANSWER" = "yes" ] || { echo "Cancelled."; exit 2; }
  fi
fi

# Lowest priority: the portal keeps the processor and the disk while Trivy runs
LOW=""
command -v nice >/dev/null 2>&1 && LOW="nice -n 19"
command -v ionice >/dev/null 2>&1 && LOW="$LOW ionice -c 3"

# Work directory inside the project (image archives are too large for a small /tmp)
WORK=$(mktemp -d "$PROJECT_DIR/.scan-tmp.XXXXXX") || exit 2
trap 'rm -rf "$WORK"' EXIT
trap 'exit 130' INT TERM

# Helper: prints the HIGH/CRITICAL list of a report as compact JSON.
# Every field is restricted to safe characters (the output ends up in SQL).
cat > "$WORK/cves.py" <<'PY'
import json, re, sys

def clean(value):
    return re.sub(r"[^A-Za-z0-9._+:~@/, <>=|^*-]", "", str(value or ""))[:120]

kind, report = sys.argv[1], json.load(open(sys.argv[2]) if len(sys.argv) > 2 else sys.stdin)
rows = []
if kind == "trivy":
    for result in report.get("Results") or []:
        for v in result.get("Vulnerabilities") or []:
            rows.append((v["VulnerabilityID"], v["Severity"], v["PkgName"],
                         v.get("InstalledVersion"), v.get("FixedVersion")))
else:  # npm audit: advisories are listed in "via"; npm gives GHSA identifiers
    for name, info in (report.get("vulnerabilities") or {}).items():
        for via in info.get("via") or []:
            if isinstance(via, dict):
                fix = info.get("fixAvailable")
                if isinstance(fix, dict) and fix.get("isSemVerMajor"):
                    fixed = "major upgrade: %s@%s" % (fix.get("name"), fix.get("version"))
                else:
                    fixed = "available" if fix else ""
                rows.append((str(via.get("url", "")).rstrip("/").split("/")[-1] or via.get("source"),
                             str(via.get("severity", "")).upper(), name, via.get("range"), fixed))
rows = sorted({tuple(clean(x) for x in r) for r in rows if r[1] in ("CRITICAL", "HIGH")},
              key=lambda r: (r[1] != "CRITICAL", bool(r[4]), r[2], r[0]))
keys = ("id", "severity", "package", "installed", "fixed")
print(json.dumps([dict(zip(keys, r)) for r in rows[:300]], separators=(",", ":")))
PY

# ── Install Trivy if missing ──────────────────────────────────────────────────
section "Checking Trivy"
INSTALL_DIR=/usr/local/bin
[ -w "$INSTALL_DIR" ] || INSTALL_DIR="$HOME/.local/bin"
PATH="$PATH:$HOME/.local/bin"
# A fixed release whose fingerprint is checked: never run a script downloaded
# from a branch. To update: change the version and both fingerprints
# (trivy_<version>_checksums.txt of the release).
TRIVY_VERSION=0.76.2
if ! command -v trivy >/dev/null 2>&1; then
  case "$(uname -m)" in
    x86_64)  TRIVY_ARCH=64bit; TRIVY_SHA256=bc0fc726e017b8927a62b2d3531d7a84ee01769daf5c99ed866dced54089fdbf ;;
    aarch64) TRIVY_ARCH=ARM64; TRIVY_SHA256=ab9d51f86e6a5fb936f605faff6b593ac51bc378fff4d3e8b9d58358b9c367c3 ;;
    *)       TRIVY_ARCH= ;;
  esac
  echo "Trivy not found — installing ${TRIVY_VERSION} into ${INSTALL_DIR}…"
  TRIVY_TGZ="$WORK/trivy.tar.gz"
  if [ -z "$TRIVY_ARCH" ]; then
    echo "  Unsupported processor: $(uname -m)"
  elif mkdir -p "$INSTALL_DIR" \
    && curl -sSfL --proto '=https' --tlsv1.2 -o "$TRIVY_TGZ" \
         "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_Linux-${TRIVY_ARCH}.tar.gz"; then
    if echo "${TRIVY_SHA256}  ${TRIVY_TGZ}" | sha256sum -c - >/dev/null 2>&1; then
      tar xzf "$TRIVY_TGZ" -C "$INSTALL_DIR" trivy
    else
      echo "  Downloaded file rejected: its fingerprint does not match"
    fi
  fi
fi
HAS_TRIVY=0
if TRIVY_VER=$(trivy --version 2>/dev/null); then
  HAS_TRIVY=1
  printf "${GREEN}✅ %s${NC}\n" "$(echo "$TRIVY_VER" | head -1)"
else
  incomplete "Trivy unavailable — Docker images will NOT be scanned"
  echo "  Install: https://aquasecurity.github.io/trivy/latest/getting-started/installation/"
fi

# ── Docker image CVE scan ─────────────────────────────────────────────────────
section "CVE Scan — Docker images"

# Same references as the deployment (including digests)
# (an image used by two services is scanned and counted once)
IMAGES=$(awk '$1 == "image:" && !seen[$2]++ {print $2}' docker-compose.yml)
[ -n "$IMAGES" ] || incomplete "No image found in docker-compose.yml"

for IMG in $IMAGES; do
  [ "$HAS_TRIVY" -eq 1 ] || break
  printf '\n%b• %s%b\n' "$CYAN" "${IMG%@*}" "$NC"
  # docker save runs with sudo; Trivy itself needs no access to the Docker socket
  # The file belongs to the caller on purpose: Trivy reads it without sudo
  # shellcheck disable=SC2024
  if ! sudo docker save "$IMG" > "$WORK/image.tar"; then
    incomplete "Image not accessible — NOT scanned (build the stack first, check sudo)"
    continue
  fi
  # Vulnerabilities only: looking for secrets in the image is the slowest part
  if ! TMPDIR="$WORK" $LOW trivy image --input "$WORK/image.tar" --severity HIGH,CRITICAL \
       --scanners vuln --format json --no-progress --quiet > "$WORK/result.json" 2>"$WORK/trivy.log"; then
    incomplete "Trivy failed — image NOT scanned"
    tail -3 "$WORK/trivy.log"
    continue
  fi
  if ! COUNTS=$(python3 -c '
import collections, json, re, sys
d = json.load(open(sys.argv[1]))
v = [x for r in d.get("Results") or [] for x in r.get("Vulnerabilities") or []]
nofix = [x for x in v if not x.get("FixedVersion")]
pkgs = collections.Counter(re.sub(r"[^A-Za-z0-9._+@/-]", "", x["PkgName"]) for x in nofix)
count = lambda l, s: sum(x["Severity"] == s for x in l)
print(count(v, "CRITICAL"), count(v, "HIGH"), count(nofix, "CRITICAL"), count(nofix, "HIGH"),
      ",".join(p for p, _ in pkgs.most_common(6)))
' "$WORK/result.json"); then
    incomplete "Unreadable Trivy result — image NOT scanned"
    continue
  fi
  read -r CRITICAL_N HIGH_N NOFIX_CRIT NOFIX_HIGH NOFIX_PKGS <<EOF
$COUNTS
EOF
  NAME=$(echo "$IMG" | sed 's|@.*||;s|.*/||;s|:.*||')

  if [ "$CRITICAL_N" -gt 0 ] || [ "$HIGH_N" -gt 0 ]; then
    printf "${RED}  ✘ %d CRITICAL · %d HIGH${NC}\n" "$CRITICAL_N" "$HIGH_N"
    python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
v = [x for r in d.get("Results") or [] for x in r.get("Vulnerabilities") or []]
for x in sorted(v, key=lambda x: x["Severity"] != "CRITICAL")[:10]:
    print("  %-9s %s %s (fixed in: %s)" % (x["Severity"], x["VulnerabilityID"], x["PkgName"], x.get("FixedVersion") or "no fix"))
' "$WORK/result.json"
    HAS_CRITICAL=1
    TOTAL_CRIT=$((TOTAL_CRIT + CRITICAL_N))
    TOTAL_HIGH=$((TOTAL_HIGH + HIGH_N))
    AFFECTED="${AFFECTED}image:${NAME}(${CRITICAL_N}c+${HIGH_N}h) "
    add_component "$NAME" "$CRITICAL_N" "$HIGH_N" "$NOFIX_CRIT" "$NOFIX_HIGH" "$NOFIX_PKGS" \
      "$(python3 "$WORK/cves.py" trivy "$WORK/result.json")"
  else
    printf '%b\n' "${GREEN}  ✅ No HIGH/CRITICAL${NC}"
  fi
done

# Trivy keeps what it extracted from each image (often more than 1 GB): only its
# vulnerability database is worth keeping between two scans
if [ "$HAS_TRIVY" -eq 1 ]; then
  if trivy clean --scan-cache >/dev/null 2>&1; then
    printf "\n${GREEN}✅ Trivy cache emptied (vulnerability database kept: %s)${NC}\n" \
      "$(du -sh "${TRIVY_CACHE_DIR:-$HOME/.cache/trivy}" 2>/dev/null | cut -f1)"
  else
    printf '%b\n' "\n${YELLOW}⚠  Could not empty the Trivy cache: trivy clean --scan-cache${NC}"
  fi
fi

# ── npm dependency audit ───────────────────────────────────────────────────────
section "npm dependency audit"

# A server only needs Docker: without npm on the host, audit with the Node image
# that builds the application (same reference, digest included)
NODE_IMAGE=$(awk '$1 == "FROM" {print $2; exit}' Dockerfile)
command -v npm >/dev/null 2>&1 || echo "npm not found on this host — using ${NODE_IMAGE%@*}"

# npm_audit DIR: prints the JSON report. Only the two package files are mounted.
npm_audit() {
  if command -v npm >/dev/null 2>&1; then
    (cd "$1" && npm audit --omit=dev --json 2>"$WORK/npm.log")
  else
    sudo docker run --rm --user node -e HOME=/tmp -w /tmp/app \
      -v "$PROJECT_DIR/$1/package.json:/tmp/app/package.json:ro" \
      -v "$PROJECT_DIR/$1/package-lock.json:/tmp/app/package-lock.json:ro" \
      "$NODE_IMAGE" npm audit --omit=dev --package-lock-only --json 2>"$WORK/npm.log"
  fi
}

for DIR in backend frontend; do
  printf '\n%b• %s%b\n' "$CYAN" "${DIR}" "$NC"
  if [ ! -f "${DIR}/package-lock.json" ]; then
    incomplete "package-lock.json not found — NOT audited"
    continue
  fi
  AUDIT=$(npm_audit "$DIR")
  # npm audit exits non-zero when it finds issues: validate the report itself
  if ! echo "$AUDIT" | python3 -c "import sys,json; json.load(sys.stdin)['metadata']['vulnerabilities']" 2>/dev/null; then
    incomplete "npm audit failed (npm registry unreachable?) — NOT audited"
    tail -3 "$WORK/npm.log" 2>/dev/null
    continue
  fi
  CRIT=$(echo "$AUDIT" | python3 -c "import sys,json; d=json.load(sys.stdin); v=d.get('metadata',{}).get('vulnerabilities',{}); print(v.get('critical',0))" 2>/dev/null || echo 0)
  HIGH=$(echo "$AUDIT" | python3 -c "import sys,json; d=json.load(sys.stdin); v=d.get('metadata',{}).get('vulnerabilities',{}); print(v.get('high',0))" 2>/dev/null || echo 0)
  MOD=$(echo "$AUDIT"  | python3 -c "import sys,json; d=json.load(sys.stdin); v=d.get('metadata',{}).get('vulnerabilities',{}); print(v.get('moderate',0))" 2>/dev/null || echo 0)

  if [ "$CRIT" -gt 0 ] || [ "$HIGH" -gt 0 ]; then
    printf "${RED}  ✘ %d critical · %d high · %d moderate${NC}\n" "$CRIT" "$HIGH" "$MOD"
    echo "$AUDIT" | python3 -c "
import sys, json
d = json.load(sys.stdin)
vulns = d.get('vulnerabilities', {})
for name, info in list(vulns.items())[:10]:
    sev = info.get('severity','?')
    if sev in ('critical','high'):
        print(f'  {sev.upper():10} {name}: {info.get(\"fixAvailable\",False) and \"fix available\" or \"no fix\"}')" 2>/dev/null || true
    HAS_CRITICAL=1
    TOTAL_CRIT=$((TOTAL_CRIT + CRIT))
    TOTAL_HIGH=$((TOTAL_HIGH + HIGH))
    PKG=$(echo "$AUDIT" | python3 -c "import sys,json;d=json.load(sys.stdin);v=d.get('vulnerabilities',{});print(','.join(n for n,i in list(v.items())[:6] if i.get('severity') in ('critical','high')))" 2>/dev/null || echo "")
    AFFECTED="${AFFECTED}npm:${DIR}(${PKG:-?}) "
    NPM_NOFIX=$(echo "$AUDIT" | python3 -c "
import sys, json, re
v = json.load(sys.stdin).get('vulnerabilities', {})
n = [(k, i['severity']) for k, i in v.items() if i.get('fixAvailable') is False and i.get('severity') in ('critical', 'high')]
print(sum(s == 'critical' for _, s in n), sum(s == 'high' for _, s in n), ','.join(re.sub(r'[^A-Za-z0-9._+@/-]', '', k) for k, _ in n[:6]))")
    read -r NOFIX_CRIT NOFIX_HIGH NOFIX_PKGS <<EOF
$NPM_NOFIX
EOF
    add_component "npm:${DIR}" "$CRIT" "$HIGH" "$NOFIX_CRIT" "$NOFIX_HIGH" "$NOFIX_PKGS" \
      "$(echo "$AUDIT" | python3 "$WORK/cves.py" npm)"
  else
    printf "${GREEN}  ✅ %d moderate${NC}\n" "$MOD"
  fi
done

# ── Write markers to database (read by the System panel) ─────────────────────
section "Scan marker"
SCAN_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# JSON results: totals, "nofix_*" counts (no fixed version published) and per-component detail
AFFECTED_CLEAN=$(echo "$AFFECTED" | sed 's/  */ /g; s/^ *//; s/ *$//')
SCAN_JSON=$(printf '{"date":"%s","critical":%d,"high":%d,"nofix_critical":%d,"nofix_high":%d,"sources":"%s","components":[%s]}' \
  "$SCAN_DATE" "$TOTAL_CRIT" "$TOTAL_HIGH" "$TOTAL_NOFIX_CRIT" "$TOTAL_NOFIX_HIGH" "$AFFECTED_CLEAN" "$COMPONENTS")
SQL_DATE="INSERT INTO settings(key,value) VALUES('last_scan_at','${SCAN_DATE}') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value"
SQL_RESULT="INSERT INTO settings(key,value) VALUES('last_scan_result','${SCAN_JSON}') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value"
if [ "$INCOMPLETE" -eq 1 ]; then
  printf '%b\n' "${YELLOW}⚠  Scan incomplete — result not saved to database${NC}"
elif printf '%s;\n%s;\n' "$SQL_DATE" "$SQL_RESULT" | db_write; then
  printf "${GREEN}✅ Results saved to database (%s)${NC}\n" "$SCAN_DATE"
  [ "$TOTAL_HIGH" -gt 0 ] || [ "$TOTAL_CRIT" -gt 0 ] && \
    printf "${YELLOW}   → %d CRITICAL · %d HIGH (%s)${NC}\n" "$TOTAL_CRIT" "$TOTAL_HIGH" "$AFFECTED_CLEAN"
else
  printf '%b\n' "${YELLOW}⚠  Could not write to the database (see the message above: is there a primary?)${NC}"
fi

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
if [ "$HAS_CRITICAL" -gt 0 ]; then
  printf '%b\n' "${RED}=== ⚠ HIGH/CRITICAL vulnerabilities detected — review before deploying ===${NC}"
  echo ""
  printf "Without any published fix yet: %d CRITICAL · %d HIGH (wait for a vendor update)\n" "$TOTAL_NOFIX_CRIT" "$TOTAL_NOFIX_HIGH"
  echo ""
  printf '%b\n' "${YELLOW}Do not update the components yourself: they are tested together.${NC}"
  echo "  • Fixes come with the versions of Crispy Portal (System screen, Status column)"
  echo "  • Advisory details: https://nvd.nist.gov/vuln"
  [ "$FAIL_ON_HIGH" -eq 1 ] && exit 1
  [ "$INCOMPLETE" -eq 1 ] && exit 2
  exit 0
elif [ "$INCOMPLETE" -eq 1 ]; then
  printf '%b\n' "${YELLOW}=== ⚠ Scan incomplete — see warnings above, no conclusion possible ===${NC}"
  exit 2
else
  printf '%b\n' "${GREEN}=== ✅ No HIGH/CRITICAL vulnerabilities ===${NC}"
  exit 0
fi
