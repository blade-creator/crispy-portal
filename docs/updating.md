# Updating

How to install a new version of the portal and act on security alerts (CVE). The version history and the upgrade notes of each version are in
[CHANGELOG.md](../CHANGELOG.md): read them before updating.

## Contents

- [Updating with one command (recommended)](#updating-with-one-command-recommended)
- [Updating a standalone installation](#updating-a-standalone-installation)
- [Updating a cluster](#updating-a-cluster)
  - [Step 1 — Note the roles](#step-1--note-the-roles)
  - [Step 2 — Copy the new archive](#step-2--copy-the-new-archive)
  - [Step 3 — Back up](#step-3--back-up)
  - [Steps 4, 5 and 7 — Update a node](#steps-4-5-and-7--update-a-node)
  - [Step 6 — Switch the leader role](#step-6--switch-the-leader-role)
  - [Step 8 — Check everything](#step-8--check-everything)
  - [Rollback](#rollback)
  - [Moving to the assistant's keepalived configuration](#moving-to-the-assistants-keepalived-configuration)
- [Moving the installation to a safe folder](#moving-the-installation-to-a-safe-folder)
- [Security alerts (CVE)](#security-alerts-cve)
  - [Scan for vulnerabilities](#scan-for-vulnerabilities)
  - [Who fixes a vulnerability?](#who-fixes-a-vulnerability)

---

## Updating with one command (recommended)

Read the upgrade notes of the new version in [CHANGELOG.md](../CHANGELOG.md),
then, on the server (or on each node, one at a time):

```bash
curl -fsSL https://crispyportal.com/install.sh | sudo sh
```

The script finds the installation (the folder recorded in
`/etc/crispy-portal.conf` at installation; for an installation made by hand, run
the command from its folder, or give `--dir`), downloads the latest release
(`--version X.Y.Z` for another one), checks its sha256 fingerprint, and keeps the
archive next to the folder. An older version is refused without `--force`.

**Standalone**: it keeps a restore point of the folder
(`before-update-<old>-to-<new>.tar.gz` next to it, it contains the secrets),
puts the new files in place, then runs `ops/update.sh` (next section).

**Cluster**: it updates **this node only**, following the steps of
[Updating a cluster](#updating-a-cluster):
1. refuses to start if the cluster is not complete and in sync (3 members, one
   leader, no lag);
2. shows the version of each node. **On the leader**, it refuses as long as a
   replica still runs the old version; once both run the new one, it offers to
   move the leader role to one of them (a few seconds without writes);
3. keeps a restore point (folder and images tagged `:previous`), puts the new
   files in place, backs up the database (read from the leader), builds,
   restarts;
4. waits until the node is back in the cluster;
5. on a node with the firewall (`sudo sh ops/install.sh firewall`), applies again the
   rules of the new version, with the same allowed addresses: the rules are
   replaced in place, the ports are never open meanwhile;
6. says which nodes are left.

If a step fails after the new files are in place, the next run of the command
resumes the update (a `.crispy-update` file in the folder marks it as
unfinished) instead of saying the version is already installed.

So: run it on one replica, then the other, then the leader. A node already on
the version says so and only applies its firewall again (if it has one). If a step fails, the script stops and
prints the commands to go back (same as [Rollback](#rollback)).

> After updating every node, check with `sudo sh ops/doctor.sh` and the **System**
> screen. The firewall of each node is already up to date (step 5).

## Updating a standalone installation

By hand, from the folder of the installation, once the new files are in place:

```bash
sudo sh ops/update.sh
```

This script:
1. Validates `.env`
2. **Backs up** the database automatically before anything else
3. Builds the new images, while the current version keeps running
4. Runs a CVE scan of the new images (optional — `--skip-scan`); answering no
   leaves the current version running
5. Deploys the containers
6. Checks that the app answers after deployment, and **rolls back
   automatically** if it does not answer within 5 minutes
7. Runs the smoke tests: if one fails, it stops in error and prints the rollback
   command (no automatic rollback: the new version may already have changed the database)

Details of each step: [`ops/update.sh`](scripts.md#opsupdatesh--safe-update-with-automatic-rollback).

> **In a cluster (3 nodes)**, `update.sh` refuses to run: its check goes through
> the local HAProxy, which can answer thanks to another node even if this one has
> failed. Follow [Updating a cluster](#updating-a-cluster) below.

## Updating a cluster

One node at a time. [The command above](#updating-with-one-command-recommended)
follows these steps for you; this section is the procedure by hand.

> 🛑 **Never stop 2 nodes at the same time.** With a single node left, etcd loses
> quorum: the database becomes read-only and the application stops working.
> **Never use `down -v`**: it erases the node's data.

**Order: both replicas first, the leader last**, after moving the leader role. The
order depends on the database role, not on the VRRP priority or the virtual IP.
In a cluster, `ops/update.sh` is **not** used (it refuses to run): its check
goes through the local HAProxy, which another node can answer for. The steps
below replace it.
Expect writes to be interrupted for a few seconds during the switchover.

| Step | Where to run it |
|---|---|
| 1. Note the roles | any node |
| 2. Copy the new archive | **all 3 nodes** |
| 3. Back up | **the leader** |
| 4. Update | **replica A**, then check |
| 5. Update | **replica B**, then check |
| 6. Switch the leader role | a node already updated |
| 7. Update | **the former leader**, then check |
| 8. Check everything | any node and the web interface |

> **During the update**, as long as the nodes do not all run the same version, a
> page of the web interface may display incompletely: the load balancer mixes files
> from the old and the new interface. Reload the page. To check one specific node,
> open `http://<NODE_IP>:3000` (with the firewall, from an address of
> `FIREWALL_ALLOW`).

> Commands run "from the parent folder" start from the folder that **contains**
> `crispy/` (`/opt/crispy-portal/` for an installation made with `install.sh`).

### Step 1 — Note the roles

*Any node, in `crispy/`.*

```bash
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
Expected: 1 `Leader` and 2 `Replica` `streaming`, zero lag. Otherwise, do not
start. **Note which node is the leader.**

### Step 2 — Copy the new archive

*All 3 nodes.*

Copy `crispy-portal-X.Y.Z.tar.gz` (the version to install, from the
[Releases](https://github.com/blade-creator/crispy-portal/releases) page) and its
`.sha256` file into the parent folder (`sudo cp … /opt/crispy-portal/`), and
check it there: `sha256sum -c crispy-portal-X.Y.Z.tar.gz.sha256`. Do not extract
it yet. Keep the archives of previous versions.

### Step 3 — Back up

*The leader, in `crispy/`.*

```bash
sudo sh ops/backup.sh
```
Also export the configuration from the web interface (**Backup** screen).

### Steps 4, 5 and 7 — Update a node

*One node at a time.*

**a. Restore point** — from the parent folder (the archive contains secrets):

```bash
sudo sh -c 'umask 077; tar czf before-update.tar.gz crispy'
sudo docker tag crispy-portal:latest crispy-portal:previous
sudo docker tag crispy-portal-patroni:latest crispy-portal-patroni:previous
```

**b. Deploy the new code** — from the parent folder (`.env` and `backups/` are
kept):

```bash
sudo tar xzf crispy-portal-X.Y.Z.tar.gz   # replace X.Y.Z
cd crispy
sudo chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh   # HAProxy runs unprivileged
sudo sh ops/check-env.sh .env
sudo docker compose ps
```

> 🛑 `docker compose ps` must **list the running containers**. An empty list means
> the Docker project name has changed: do not continue, the stack would start with
> empty volumes. If `.env` contains `COMPOSE_PROJECT_NAME`, that line must be
> kept: the data volumes carry that name.

**c. Build, then restart** — in `crispy/`:

```bash
sudo docker compose build                # while the node is still running
sudo docker compose down                 # WITHOUT -v
sudo docker compose up -d
```

**d. Check before moving to the next node** — on the updated node:

```bash
sudo sh ops/install.sh status
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
⏳ **Wait a little before concluding.** After the restart, the node needs some time
to come back: just after `up -d`, `status` can report it as not ready, and
`patronictl` may not show the final state yet. Run the two commands again until the
result is the expected one. If it still is not after several minutes, look at the
logs (`sudo docker compose logs --tail=50`).

Expected: all 3 nodes ready, 1 Leader and 2 Replica `streaming`. Otherwise, do not
continue.

### Step 6 — Switch the leader role

*A node already updated.* Do this after both replicas, before touching the former
leader.

```bash
# Choose a node that is already updated (interactive questions)
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml switchover
```
Check with `list`, then perform step 7 on the former leader.

### Step 8 — Check everything

- `sudo sh ops/smoke.sh http://<VIP_IP>`;
- **Cluster** card of the **System** screen: "Operational";
- sign in, display and edit a tile.

**Vulnerability scan** (recommended) — in `crispy/`, on **one node that does not
hold the virtual IP** (`ip -br a | grep <VIP_IP>` shows which one does):

```bash
sudo sh ops/scan.sh
```

One node is enough: the result appears in the **System** screen of every node.
The scan takes the processor for several minutes; on the node that holds the
virtual IP, the portal would slow down and keepalived could move the virtual IP
(see [System requirements](requirements.md#heavy-scripts-not-on-the-node-holding-the-virtual-ip)).

### Rollback

*On the affected node.*

```bash
cd crispy && sudo docker compose down              # WITHOUT -v
cd .. && sudo tar xzf before-update.tar.gz         # restores the previous folder
sudo docker tag crispy-portal:previous crispy-portal:latest
sudo docker tag crispy-portal-patroni:previous crispy-portal-patroni:latest
cd crispy && sudo docker compose up -d             # without --build
```
> If the new version changed the database schema (`migration_applied` message in
> the application logs), going back to the previous code is not enough: the backup
> must be restored as well (see [Backup and restore](backup-restore.md)).

### Moving to the assistant's keepalived configuration

Only for a cluster whose keepalived was configured by hand, before the assistant
existed. Do it once, **after** the 3 nodes have been updated.

1. Generate a value (`openssl rand -hex 4`) and add the same
   `VRRP_AUTH_PASS=…` line to the `.env` of the 3 nodes.
2. On the **two nodes that do not hold** the virtual IP:
   `sudo systemctl stop keepalived`.
3. On the node that holds it: `sudo sh ops/install.sh vip` (short interruption of the
   IP).
4. Then run the same command on the other two.
5. Check that **only one** node holds the IP: `ip -br a show <interface>`.

The new configuration communicates in unicast: as long as the nodes do not share
the same one, several of them may hold the IP.

## Moving the installation to a safe folder

For an installation in a folder that another account than root can change,
usually a home folder such as `/home/<user>/crispy`. Since 1.14.2,
`install.sh` refuses to update it and `sudo sh ops/install-cron.sh` refuses to
schedule the backup there, until it is moved; `sudo sh ops/doctor.sh` reports
it. The scripts run as root, so that account could get root access through
them (see [Commands are run with sudo](README.md#commands-are-run-with-sudo)).

**Move it first, then update**: the move needs no new version, and the
commands below work with the version already installed.

The data stays in place: it is in the Docker volumes, named after the project
(`crispy`), not after the folder. In a cluster, move **one node at a time**,
and wait until it is back before moving the next one; its portal is stopped
for about a minute.

On the node, replace `/home/<user>/crispy` with the current folder:

```bash
cd /home/<user>/crispy
sudo docker compose down                         # WITHOUT -v: the data stays
sudo mkdir -p /opt/crispy-portal
sudo mv /home/<user>/crispy /opt/crispy-portal/crispy
cd /opt/crispy-portal/crispy
sudo chown -R root:root . && sudo chmod -R go-w .
sudo docker compose up -d
printf 'CRISPY_DIR=/opt/crispy-portal/crispy\n' | sudo tee /etc/crispy-portal.conf
```

Then:
1. If this node makes the nightly backup (`sudo crontab -l | grep ops/backup.sh`
   shows a line), schedule it again from the new folder:
   `sudo sh ops/install-cron.sh` (it replaces the old line).
2. Check: `sudo sh ops/install.sh status` and `sudo sh ops/doctor.sh`. Once
   updated to 1.14.2 or later, the **Permissions** section of `doctor.sh` must
   be ✅.
3. The archives and restore points left next to the old folder can be moved to
   `/opt/crispy-portal/` or deleted (they contain the secrets).

The virtual IP (keepalived) and the firewall do not depend on the folder:
nothing to change.

## Security alerts (CVE)

### Scan for vulnerabilities

```bash
sudo sh ops/scan.sh
# Output: prioritised list of HIGH/CRITICAL CVEs for exactly what is deployed
```

The scan covers the Docker images and the npm dependencies. It uses **Trivy**
(installed automatically if missing) and `npm audit` (run in a Node container if
npm is not installed on the host). It can be run from any node: the result is
saved on the primary and shown by the **System** screen of the whole cluster. It
describes the node it ran on. Details: [`ops/scan.sh`](scripts.md#opsscansh--cve-scan).

### Who fixes a vulnerability?

> 🛑 **Do not update the components yourself** (HAProxy, etcd, PostgreSQL,
> Patroni, npm packages): they are tested together, and a version changed by
> hand can break the cluster. Fixes reach you through the versions of Crispy
> Portal: keep it up to date ([Releases](https://github.com/blade-creator/crispy-portal/releases)).

The **Status** column of the vulnerability table (**System** screen) says where
each fix stands:

| Component | Where the fix comes from |
|---|---|
| Images built by Crispy Portal: `crispy-portal`, `crispy-portal-patroni` | They take the Alpine or Debian fixes at each build: a published fix is applied at the next update of Crispy Portal. |
| Official images used as they are: `haproxy`, `etcd` | Crispy Portal does not modify them, on purpose: rebuilding third-party images means maintaining them. A fix arrives when the official image includes it, then in the next version of Crispy Portal, which pins that image. |
| npm dependencies of the portal (`npm:backend`, `npm:frontend`) | Fixed in a next version of Crispy Portal. |
| Any component, **no published fix** | Nobody can fix it yet: the publisher has not released a fix. Assess your exposure (orange box in the **System** screen) and scan again regularly. |

To report a vulnerability that needs a quick fix: see [SECURITY.md](../SECURITY.md).
Details of a CVE: https://nvd.nist.gov/vuln. Updating the components in the code
of Crispy Portal: [Contributing](../CONTRIBUTING.md#updating-the-components-maintainer).
