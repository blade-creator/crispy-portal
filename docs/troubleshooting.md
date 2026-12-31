# Troubleshooting

Start with the 30-second diagnosis, then look for your symptom below.

## Contents

- [30-second diagnosis](#30-second-diagnosis)
- [Everyday commands](#everyday-commands)
- [Sign-in and web interface](#sign-in-and-web-interface)
  - [Login: "Too many login attempts"](#login-too-many-login-attempts)
  - [System screen: scan or backup marker missing](#system-screen-scan-or-backup-marker-missing)
- [Emergencies](#emergencies)
  - [The app answers 503 Service Unavailable](#the-app-answers-503-service-unavailable)
  - [The database is no longer reachable](#the-database-is-no-longer-reachable)
  - [No disk space left](#no-disk-space-left)
  - [Full reset (data loss!)](#full-reset-data-loss)
  - [An `ops/` script prints nothing](#an-ops-script-prints-nothing)
- [Cluster runbook](#cluster-runbook)
  - [etcd does not form the cluster](#etcd-does-not-form-the-cluster)
  - [Patroni refuses to start](#patroni-refuses-to-start)
  - [The app cannot write to the database](#the-app-cannot-write-to-the-database)
  - [HAProxy does not start ("could not resolve address")](#haproxy-does-not-start-could-not-resolve-address)
  - [HAProxy restarts in a loop ("Permission denied")](#haproxy-restarts-in-a-loop-permission-denied)
  - [The VIP does not move](#the-vip-does-not-move)
  - [Several machines answer for the VIP](#several-machines-answer-for-the-vip)
  - [A first deployment failed](#a-first-deployment-failed)

---

## 30-second diagnosis

```bash
sudo sh ops/doctor.sh
```

This script checks everything (containers, database, Patroni cluster, the
`APP_BASE_URL` in use, TLS certificate, disk space, last backup) and shows ✅/✘
with, for each problem, the exact command to run. Details:
[`ops/doctor.sh`](scripts.md#opsdoctorsh--full-diagnosis).

See also the **System** screen in the administration interface.

## Everyday commands

```bash
# State of the containers
sudo docker compose ps

# Smoke tests (healthz, readyz, login page, API authentication)
sudo sh ops/smoke.sh

# Or directly with curl
curl http://<IP>/healthz
curl http://<IP>/readyz

# Logs: all containers, or a single service
sudo docker compose logs -f
sudo docker compose logs -f app
sudo docker compose logs -f patroni
sudo docker compose logs -f haproxy
sudo docker compose logs -f etcd

# The real cause of an "Internal error" page
sudo docker compose logs app --since 10m | grep request_error

# Stop (data stays in the Docker volumes)
sudo docker compose down

# Apply a change made to .env (a restart does not re-read it)
sudo docker compose up -d --force-recreate app
```

## Sign-in and web interface

| Symptom | What to check |
|---------|---------------|
| After the installation, the portal never answers and `sudo docker compose ps -a` shows `app` as `Restarting` | The application refuses its configuration: `sudo docker compose logs --tail=20 app` gives the reason. Fix `.env`, then `sudo sh ops/install.sh start`. An address that looks right but is refused holds an invisible character (before 1.15.1, Backspace could be stored): type the whole line again. |
| `Could not load the "sharp" module` or `Unsupported CPU` in the logs of `app` | The virtual machine shows a processor that is too old: see [Processor](requirements.md#processor). Nothing to install again: change the type, then stop and start the machine. |
| "Access denied" after SSO login | The user belongs to no admin group. Check the groups returned by the IdP and the list of admin groups. |
| Local sign-in: "incorrect credentials, or account temporarily locked" | Wrong password, or the account is locked: another administrator uses **Unlock**, or run `sudo sh ops/admin.sh unlock <email>`. |
| Verification code always refused | The clock of the phone or of a node is wrong. Check `timedatectl` on each node (NTP). |
| Lost phone and no recovery code | Another administrator uses **Reset verification**, or run `sudo sh ops/admin.sh reset-otp <email>`. |
| "Too many login attempts" | Limit of failed attempts reached: see [below](#login-too-many-login-attempts). |
| Groups are not received | Wrong claim or attribute name. With OIDC, set `OIDC_DEBUG_CLAIMS=1` to see the received claims in the logs; also check the mapper on the IdP side. |
| Immediate logout / login loop | `SECURE_COOKIES=true` in `.env` while the page is on HTTP: remove the line. Behind a reverse proxy, it must send `X-Forwarded-Proto`. |
| Browser blocks the page with an HSTS error, no way to continue | HSTS applies to a name on **every port**: another application on that name (or the parent domain) enabled it. Install a certificate the browser trusts for that name, or use another name. |
| An administrator is signed out while using the portal | Normal: 30 minutes without activity (adjustable), and 4 hours after the sign-in in all cases. See [Administrators' session](administration.md#administrators-session). |
| SSO sign-in fails after switching to HTTPS | Set `APP_BASE_URL` to the `https://` address, declare that callback URL on the IdP and enable the redirect. |
| SSO callback error (invalid URL) | Set `APP_BASE_URL` and declare the exact callback URL on the IdP side. |
| SSO sends the browser back to the old name or to port 443 | `APP_BASE_URL` must hold the exact public address, port included (`https://name:8443`), and the container must be recreated: `sudo docker compose up -d --force-recreate app` (a `restart` does not re-read `.env`). |
| SAML: `InResponseTo is not valid` in the logs | The same response was sent twice (page reloaded, back button). Sign in again from the start, in a new window. |
| SAML: `Invalid signature` in the logs | The identity provider does not sign the assertion, or its certificate has changed. Turn on the signature of the assertions on the IdP (Keycloak: *Sign assertions*), or import its metadata again. |
| SAML: `Responder error` in the logs | The identity provider refused the request: its message follows (for example `InvalidNameIDPolicy`). Check the client configuration on the IdP. |
| Behind a reverse proxy, the audit log shows the proxy's address for everyone, or everyone gets "Too many login attempts" together | Since 1.15.0 the portal believes `X-Forwarded-For` only from the proxies it knows: set `TRUSTED_PROXIES` (see [HTTPS — Behind a reverse proxy](https.md#behind-a-reverse-proxy-nginx-traefik-f5)). |
| Public API: 404, 401 or 403 | See [Public API — Troubleshooting](api.md#troubleshooting). |
| "File too large" on upload | Limits: logos 5 MB, page background and sign-in picture 25 MB, files of the tiles 100 MB, CSV import 1 MB, certificate files 64 KB. |

### Login: "Too many login attempts"

Local sign-in accepts 10 failed attempts per address, and 50 in total, every
15 minutes. Separately, all sign-in addresses (`/auth/…`) accept 20 requests per
minute per address. Wait for the window to end.

This limit is not the account lock (`sudo sh ops/admin.sh unlock <email>`, see
[Script reference](scripts.md#opsadminsh--recover-the-access-to-the-administration)).

To reset all the counters at once, on the node holding the database leader:
```bash
sudo docker compose exec patroni psql -U postgres -d dashboard \
  -c "DELETE FROM rate_limit_hits;"
```

### System screen: scan or backup marker missing

Symptom: the **System** screen shows "No backup recorded", or no CVE scan,
although the scripts have been run.

Possible causes:
- The script exited silently before the marker section (see
  [An `ops/` script prints nothing](#an-ops-script-prints-nothing)).
- The scan was **incomplete**: nothing is saved. Look for the `⚠` lines in its
  output.
- The database could not be written to (no primary, or HAProxy down) — the script
  prints the error. Results are saved through HAProxy, so any node can run it.
- The `settings` table does not exist (migration not applied):
  ```bash
  sudo docker compose exec patroni psql -U postgres -d dashboard \
    -c "SELECT key, value FROM settings;"
  ```

## Emergencies

### The app answers 503 Service Unavailable

```bash
sudo docker compose ps              # find the failing container
sudo docker compose logs haproxy    # does HAProxy have a healthy backend?
sudo docker compose logs app        # did the app start?
```

### The database is no longer reachable

```bash
sudo docker compose logs patroni
# Check which node is the primary:
for ip in <IP1> <IP2> <IP3>; do
  echo -n "$ip: "; curl -s http://$ip:8008/primary -o /dev/null -w "%{http_code}\n"
done
```

### No disk space left

Signs: an update stops with `Not enough free space for Docker`, or the build
fails with `You don't have enough free space in /var/cache/apt/archives/` or
`no space left on device`. Docker keeps everything in `/var/lib/docker`: look
at the free space of the file system that holds it (often `/var`), not of
`/var/log`.

`sudo sh ops/doctor.sh` (section **Disk space**) and the **System** screen (card
**Logs and storage**) show what takes the space: database, audit log, container
logs.

```bash
df -h /var/lib/docker
sudo docker system df               # images, build cache, volumes
sudo docker builder prune -af       # build cache: often the largest, safe to empty
sudo docker image prune -f          # images no longer used by a container
```

These commands never touch the data, which is in the volumes. **Never** run
`docker volume prune` nor `docker system prune --volumes`: they delete the
database. Then run the update again: the old containers kept running.

On a small `/var` (test servers), run them before each update; otherwise give
Docker more space (see [Requirements](requirements.md#disk)).

When the audit log is what grows, shorten its retention (**Audit** screen,
**Log retention** card).

### Full reset (data loss!)

```bash
sudo docker compose down -v         # removes containers AND volumes
sudo docker compose up -d --build
```

> Then restore from a backup: `sudo sh ops/restore.sh <file.sql.gz>` (see
> [Backup and restore](backup-restore.md)).

### An `ops/` script prints nothing

Symptom: `ops/backup.sh` or `ops/scan.sh` starts and returns to the prompt without
printing anything.

Typical cause: a sourced file (`.env`) contains an `exit` or a failing command;
with `set -eu`, the parent shell is killed before the first `echo`.

Diagnosis:
```bash
sh -x ops/backup.sh 2>&1 | head -40
# The trace stops at the last line executed before the script died
```

Solution: the current version of `backup.sh` no longer loads `.env` — if the
problem comes back after editing the script by hand, check that no `source .env`
or `. .env` without `|| true` has been reintroduced.

## Cluster runbook

The volume names below assume the default project name `crispy` (see
[Volume snapshot](backup-restore.md#volume-snapshot)).

### etcd does not form the cluster

```bash
ping <NODE2_IP>                     # connectivity between nodes, from node1
sudo docker compose logs etcd

# Health of a member (distroless image → etcdctl, not curl)
sudo docker compose exec etcd etcdctl endpoint health
sudo docker compose exec etcd etcdctl member list   # list the known members

# Corrupted volumes → reset, ONLY on a cluster that has never formed: stop all
# 3 nodes first, then on each of them (Patroni will recreate its data)
sudo docker compose down
sudo docker volume rm crispy_etcd_data
# (ETCD_INITIAL_CLUSTER_STATE=new is the default value)
```

On a cluster in service, never erase etcd on several nodes: a single member
that lost its data can be replaced, the others keep the quorum.

### Patroni refuses to start

```bash
sudo docker compose logs patroni
curl http://<NODE_IP>:8008/health    # {"state":"running",...}
curl http://<NODE_IP>:8008/primary   # 200 = primary, 503 = replica

# Leftovers from a previous deployment, on a REPLICA only: it copies the data
# back from the leader at its next start. Never on the leader, nor in standalone
# mode: that erases the database (back up first, ops/backup.sh)
sudo docker compose down
sudo docker volume rm crispy_pg_data
```

### The app cannot write to the database

```bash
# Find the primary among the 3 nodes
for ip in <NODE1_IP> <NODE2_IP> <NODE3_IP>; do
  echo -n "$ip: "; curl -so /dev/null -w "%{http_code}\n" http://$ip:8008/primary
done
# Only the primary returns 200
```

### HAProxy does not start ("could not resolve address")

```bash
sudo docker compose logs haproxy
```
HAProxy resolves backend names at startup. The `app` backend uses Docker's
internal DNS through the `resolvers docker` section + `init-addr none` in
`ha/haproxy.cfg`: without them, HAProxy refuses to start until the `app` container
is up. Do not remove these directives.

### HAProxy restarts in a loop ("Permission denied")

HAProxy runs as an unprivileged user. The files mounted into the container must be
readable:
```bash
sudo chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh
sudo docker compose up -d haproxy
```

### The VIP does not move

```bash
journalctl -u keepalived -f          # on the affected node
curl -sf http://localhost/healthz    # must answer 200
ip addr show | grep <VIP_IP>
```
If the VIP is assigned but unreachable, check the NSX-T Address Bindings (see
[Virtual IP](install-cluster.md#virtual-ip-keepalived)).

### Several machines answer for the VIP

`sudo sh ops/doctor.sh` reports `Another machine also answers for the virtual
IP` and names each answer:
- **another node**: two nodes hold the VIP. Compare `journalctl -u keepalived`
  on the nodes; `sudo systemctl restart keepalived` on the node that should
  not hold it;
- **not a node**: the network answers in a node's place, usually a virtual
  network (NSX-T…) that kept the old address of the VIP after it moved. The
  keepalived logs then show a single MASTER. Fix it on the network side
  (address discovery, ARP suppression, Address Bindings).

### A first deployment failed

See [If a first deployment fails](install-cluster.md#if-a-first-deployment-fails):
the data must be erased on every node before trying again.
