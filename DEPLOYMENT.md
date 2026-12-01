# Deployment Guide — Crispy Portal

This guide covers server installation and operation.
For configuration through the interface (SSO, tiles, appearance…), see `ADMINISTRATION.md`.
For day-to-day diagnostics, backups and updates, see `OPERATIONS.md`.

---

## How it works (read this first)

There is **only one** `docker-compose.yml` file. Its behaviour is driven entirely
by the `.env` file. The start command is **always the same**:

```bash
sudo docker compose up -d --build
```

Compose starts 4 containers on each machine:

| Container | Role | Image | Port |
|-----------|------|-------|------|
| `haproxy` | Single entry point (web + database routing) | `haproxy:3.2-alpine` | **80** and **443** ← this is where you connect |
| `app`     | The application (Node + React interface) | built locally | 3000 (internal) |
| `patroni` | PostgreSQL 16 managed for high availability | built locally (based on `postgres:16`) | 5432 (internal) |
| `etcd`    | Cluster coordination (primary election) | `quay.io/coreos/etcd` (official) | 2379 (internal) |

> **Note — etcd image.** The **official** `quay.io/coreos/etcd` image is used
> (not Bitnami, whose free tags were withdrawn in 2025). It is *distroless*: it
> contains no shell and no `curl`. Query it with `etcdctl` (see the runbook, §6).

> **Note — why HAProxy even in standalone mode?**
> So that moving from standalone to HA changes **nothing** in the application
> configuration: it always talks to `haproxy`, which routes to the right database.
> One design, two sizes.

Two modes, selected by `.env` alone:

| Mode | Condition in `.env` | Intended for |
|------|---------------------|--------------|
| **Standalone** (1 node) | `NODE2_IP` / `NODE3_IP` absent | Development, testing, small site |
| **HA** (3 nodes) | `NODE2_IP` + `NODE3_IP` set | Production, fault tolerance |

> **Note — transfer to the VMs.**
> The VMs are assumed to be on a separate network. The project is transferred as
> the archive `crispy-portal-X.Y.Z.tar.gz`, where `X.Y.Z` is the version number
> (git is not needed). On each VM:
> ```bash
> tar xzf crispy-portal-X.Y.Z.tar.gz
> cd crispy
> ```

---

## 1. Standalone deployment (1 node)

The simplest option — do this first to validate the installation.

### 1.1 Prerequisites

```bash
# Docker + Docker Compose v2
curl -fsSL https://get.docker.com | sh
```

> **Note — security.** The user is **not** added to the `docker` group: being a
> member is equivalent to having root access on the machine. Docker commands are
> therefore prefixed with `sudo` throughout this guide.

### 1.2 Installation (assistant, recommended)

```bash
sh ops/install.sh init     # answer "1" to the number of nodes
sh ops/install.sh start    # checks, starts, then follows the startup
```

`init` generates the secrets and passwords and writes `.env`. Docker commands ask
for confirmation before using `sudo`.

The application is then available at **`http://<VM-IP>`** and
**`https://<VM-IP>`** (self-signed certificate until you upload yours, section 3).

**Manual installation** (without the assistant): `cp .env.example .env`, fill in
the variables (section 1.3), run `sh ops/check-env.sh .env`, then
`sudo docker compose up -d --build`.

### 1.3 `.env` variables to fill in

**Application** — required in every mode:

| Variable | Role |
|----------|------|
| `SESSION_SECRET` | Signs session cookies (≥ 32 random characters) |
| `APP_SECRET_KEY` | AES-256 encryption of the secrets in the database and of exports |
| `ADMIN_BOOTSTRAP_EMAIL` | Email of the first local administrator |
| `ADMIN_BOOTSTRAP_PASSWORD` | Its temporary password (used once, then removable) |
| `NODE_ENV=production` | Enables the strict security checks |
| `SECURE_COOKIES` | Optional: cookies are secure automatically over HTTPS; `true` forces it |
| `APP_BASE_URL` | Public URL, required for SSO callbacks |

**Database** — Patroni and etcd run even in standalone mode (1 member):

| Variable                      | Standalone value                          |
| ----------------------------- | ----------------------------------------- |
| `NODE_NAME`                   | `pg-node1`                                |
| `NODE_IP`                     | IP of the VM (shown by `ip a`)            |
| `NODE1_IP`                    | same IP as `NODE_IP`                      |
| `POSTGRES_PASSWORD`           | a password of your choice                 |
| `POSTGRES_REPL_PASSWORD`      | a password of your choice                 |
| `POSTGRES_SUPERUSER_PASSWORD` | a password of your choice                 |
| `ETCD_INITIAL_CLUSTER`        | `pg-node1=http://<IP>:2380` *(1 entry)*   |
| `PATRONI_ETCD3_HOSTS`         | `<IP>:2379` *(1 host)*                    |

> **Note.** Leaving `NODE2_IP` and `NODE3_IP` **empty or commented out** is enough
> to stay in standalone mode: the HAProxy entrypoint removes the missing backends
> automatically.

> **Warning — never change these once in production:**
> `SESSION_SECRET` (logs everyone out) and above all `APP_SECRET_KEY`
> (makes configuration exports and already encrypted SSO secrets unreadable).

Generate strong secrets:

```bash
openssl rand -hex 32   # one value for SESSION_SECRET, another for APP_SECRET_KEY
```

> ⚠ **If the deployment fails**, erase the data before trying again: see
> "If a first deployment fails" (section 2).

### 1.4 First login

1. Open `http://<VM-IP>/debug-admin` (or click **"Initial setup (local admin)"**)
2. Sign in with `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD`
3. Choose your own password and set up two-step verification with an
   authenticator app; keep the 10 recovery codes in a safe place
4. Configure SSO (**Authentication** tab — see `ADMINISTRATION.md`), with at
   least one **admin group**
5. Remove `ADMIN_BOOTSTRAP_PASSWORD` from `.env`, then run
   `sudo docker compose up -d` to reload

The `.env` account is created only while no local administrator exists: changing
these variables later has no effect. Further accounts are created in the
**Local accounts** tab. The one-time codes depend on the time: keep the nodes
synchronised (NTP).

---

## 2. HA deployment — 3 nodes (production)

### 2.1 Architecture

```
                   ┌───────────────────────────────────┐
                   │  VIP: 192.168.1.10 (keepalived)   │  ← single entry point
                   └─────────────────┬─────────────────┘
                                     │ :80 / :443
                   ┌─────────────────▼─────────────────┐
                   │  HAProxy of the node currently    │
                   │  holding the VIP                  │
                   └───┬───────────────┬───────────────┘
                       │               │       (balances across the 3 apps)
        ┌──────────────▼──┐   ┌────────▼────────┐   ┌─────────────────┐
        │ Node1           │   │ Node2           │   │ Node3           │
        │ 192.168.1.11    │   │ 192.168.1.12    │   │ 192.168.1.13    │
        │ app             │   │ app             │   │ app             │
        │ Patroni replica │   │ Patroni PRIMARY │   │ Patroni replica │
        │ etcd            │   │ etcd (leader)   │   │ etcd            │
        └─────────────────┘   └─────────────────┘   └─────────────────┘
```

**Principle:**

- `keepalived` floats a virtual IP (**VIP**) to a healthy node → a single web
  entry point, which moves by itself if the node fails.
- HAProxy balances web requests across the 3 `app` containers (`leastconn`,
  health check on `/healthz`).
- The app always writes to `haproxy:5432`, which routes **to the Patroni primary
  only** (detected through the `/primary` REST API: 200 = primary, 503 = replica).
- Patroni handles streaming replication and elects a new primary through etcd
  (quorum 2/3).

### 2.2 Prerequisites on each node

```bash
# Docker + Docker Compose v2 (without adding to the docker group — see note §1.1)
curl -fsSL https://get.docker.com | sh

# keepalived — installed on the host (not in Docker)
sudo apt-get install -y keepalived curl

# Check that ports 80 and 443 are free
sudo ss -tlnp | grep -E ':(80|443) ' || echo "ports 80 and 443 are free"
```

### 2.3 Ports to open between the 3 nodes (firewall)

| Port | Protocol | Use |
|------|----------|-----|
| 80, 443 | TCP | HAProxy — incoming web traffic (VIP) |
| 3000 | TCP | App — load balancing between nodes |
| 5432 | TCP | PostgreSQL — replication + HAProxy checks |
| 8008 | TCP | Patroni REST API — HAProxy health checks |
| 2379, 2380 | TCP | etcd — client / peer |
| 112 | VRRP | keepalived (VIP advertisements) |

Ports 3000, 5432, 8008, 2379 and 2380 must only be reachable by the nodes:
Patroni and etcd act on the database for anyone who can reach them. Docker
publishes these ports **around** `ufw` and the host's usual rules, so a host
firewall does not protect them: use `ops/install.sh firewall` (§2.8).

### 2.4 Create the configuration (assistant)

Extract the archive on the 3 nodes (`cd crispy`).

**On node 1:**

```bash
sh ops/install.sh init     # answer "3" to the number of nodes
scp cluster.env <user>@<IP2>:<path>/crispy/
scp cluster.env <user>@<IP3>:<path>/crispy/
```

The assistant asks once for the names, the addresses, the administrator account
and the entry point (virtual IP or external load balancer). It generates the
secrets and builds the etcd lists.

**On nodes 2 and 3:**

```bash
sh ops/install.sh join cluster.env   # recognises the node by its address
```

> 🔒 `cluster.env` contains every secret: transfer it over a secure channel, then
> **delete it on the 3 nodes**. Each `.env` is then sufficient.

**Manual configuration**: only `NODE_NAME`, `NODE_IP`, `VRRP_PRIORITY`
(101, 100, 99) and `VRRP_INTERFACE` differ from one node to another. All other
variables are **identical on the 3 nodes** (see `.env.example`). Check with
`sh ops/check-env.sh .env`.

### 2.5 Start the cluster

> **Moving from a standalone installation to a cluster.** The existing node keeps
> a single-member etcd, and `ETCD_INITIAL_CLUSTER` is ignored on existing data. If
> there is nothing to keep, erase the node's volumes before starting:
> `sudo docker compose down -v` (**erases the database**; export the configuration
> from the web interface first if needed).

```bash
# On each node, in any order
sh ops/install.sh start
```

The nodes can be started **at any time**: each service waits for the others by
itself. The cluster forms as soon as 2 nodes out of 3 are reachable (quorum); the
third one then joins.

`start` checks the node (ports, `.env`, network, leftover data), starts it, then
shows what is missing for each node. `Ctrl-C` does not stop the stack;
`sh ops/install.sh status` shows the state again at any time.

What happens automatically:

1. `etcd` starts and waits for its peers → cluster formed at quorum (2/3)
2. `patroni` waits for etcd, initialises Postgres on one node and elects a primary
3. The other nodes synchronise through streaming replication
4. `haproxy` routes the database to the primary and balances web traffic across
   the apps
5. `app` waits for the database (`waiting_for_database` message), then starts

### If a first deployment fails

> ⚠ **You must erase the data before trying again.** etcd and PostgreSQL keep what
> was created during the failed attempt: **the new `.env` configuration may then
> be ignored** (for example `ETCD_INITIAL_CLUSTER` and the PostgreSQL passwords).

> ⚠ **In a cluster, erase all 3 nodes BEFORE restarting any of them.** A node that
> is erased and restarted while the others keep their data is rejected
> (`member … has already been bootstrapped`), and nodes can end up in separate
> clusters, **each with its own leader**.

**Step 1 — on every node** (only one in standalone mode), from `crispy/`:

```bash
sudo docker compose down -v                 # stop the stack AND erase the volumes
sudo docker volume ls | grep -E '_(etcd|pg)_data'      # must show nothing
```

**Step 2 — on every node**, fix and then check `.env`:

```bash
nano .env
sh ops/check-env.sh .env

# In a cluster: this fingerprint must be IDENTICAL on the 3 nodes
grep -vE '^(NODE_NAME|NODE_IP|VRRP_PRIORITY|VRRP_INTERFACE)=|^[[:space:]]*(#|$)' .env | sort | sha256sum
```

**Step 3** — once steps 1 and 2 are done everywhere, restart the nodes (in any
order):

```bash
sudo docker compose up -d --build
```

**Step 4** — check that only one cluster exists:

```bash
sudo docker compose exec etcd etcdctl endpoint status --cluster -w table  # 3 rows, 1 leader
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list      # 1 Leader + 2 Replica
```

> 🛑 **Only for an installation that holds no data yet.**
> `down -v` **permanently deletes the database** (tiles, SSO configuration, logos,
> audit). Never use it to troubleshoot a cluster already in service: in that case,
> back up (`ops/backup.sh`) and follow the "Troubleshooting" section.

### 2.6 Check the cluster

```bash
# Container status
sudo docker compose ps

# Patroni cluster — must show 1 Leader + 2 Replica
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# The application answers
curl http://<NODE_IP>/healthz
```

The **System** tab of the web interface also shows the cluster state: mode,
leader, etcd quorum, and the state of the application, etcd and the database on
each node. The keepalived virtual IP is not checked there.

### 2.7 Virtual IP (keepalived)

Two options:

- **External load balancer** (NSX-T, F5…): it balances across port 80 (or 443,
  in TCP mode) of the 3 nodes, checks `/healthz`, and **nothing is installed on the nodes**.
- **keepalived on the nodes**, configured by the assistant, on each of the 3:

```bash
sh ops/install.sh vip              # shows the configuration and asks for confirmation
sh ops/install.sh vip --print-only # runs nothing: manual method
```

Only after confirmation, with `sudo`, the assistant installs `keepalived` and
`curl` if needed, creates the unprivileged `keepalived_script` account, writes
`/etc/keepalived/keepalived.conf` (the previous one is kept), checks the syntax,
then restarts the service. keepalived runs outside Docker; the product has **no
privileged container for the virtual IP**.

> **`keepalived -t` only prints `Terminated`**: a defect of some versions (2.2.7
> on Debian 12, for example) when the check script runs under an unprivileged
> account. The assistant therefore checks a copy in which that script is assigned
> to `root` (nothing is executed); the installed configuration keeps
> `keepalived_script`. After a manual installation, check with
> `systemctl status keepalived`.

Variables used: `VIP_IP`, `VIP_PREFIX` (24 by default), `VRRP_ROUTER_ID`
(51 by default), `VRRP_AUTH_PASS` (8 characters, identical on the 3 nodes),
`VRRP_PRIORITY`, `VRRP_INTERFACE`.

> **Cluster configured before the assistant existed**: add `VRRP_AUTH_PASS` (a
> single value, `openssl rand -hex 4`) to the `.env` of the 3 nodes, then run
> `vip` on **all three** one after the other. The new configuration communicates in
> unicast: as long as the nodes do not share the same one, several of them may hold
> the IP.

```bash
# Only one node must hold the VIP
ip -br a show <interface>
```

> #### ⚠️ VCD / NSX-T — allow the VIP
> By default, NSX-T blocks undeclared IPs (anti-spoofing). On **each VM**:
> 1. NSX-T Manager → **Networking** → **Segments** → VM port → **Edit**
> 2. **Address Bindings** → **+ Add** → enter `<VIP_IP>/32`
> 3. Repeat on the 3 VMs (each one must be able to hold the VIP)
>
> Without this, the VIP does not answer, even if keepalived assigns it correctly.

### 2.8 Firewall for the cluster ports

On **each of the 3 nodes**, once the cluster is running:

```bash
sh ops/install.sh firewall           # shows the allowed addresses, asks for confirmation
sudo /usr/local/sbin/crispy-firewall status   # packet counters of the rules
```

Ports 2379, 2380, 8008, 5432 and 3000 of the node then only accept new
connections from the 3 nodes (`NODE1_IP` … `NODE3_IP`), the VIP, and the
addresses listed in `FIREWALL_ALLOW` (`.env`, comma-separated, for a monitoring
server or an admin workstation). Ports 80/443 stay open to everyone. The rules
live in Docker's `DOCKER-USER` chain (the only one Docker does not bypass); a
`crispy-firewall` systemd service puts them back at every boot, after Docker.

Run the command again on every node after changing `NODEx_IP`, `VIP_IP` or
`FIREWALL_ALLOW`. To remove everything: `sh ops/install.sh firewall --remove`.

> Commands such as `curl http://<NODE_IP>:8008/health` in this guide must then
> be run from a node, or from an address in `FIREWALL_ALLOW`.

Two other protections need no action:
- The Patroni REST API refuses changes (switchover, restart, configuration)
  without its password. The password is derived from
  `POSTGRES_SUPERUSER_PASSWORD`, or set by `PATRONI_RESTAPI_PASSWORD` (identical
  on the 3 nodes). `patronictl` inside the container uses it automatically.
- PostgreSQL accepts the superuser (`postgres`) and replication accounts only
  from the nodes and the local Docker network. The application account stays
  reachable from the network (port 5432, subject to the firewall).

---

## 3. HTTPS

HAProxy listens on **80** and **443** on every node. At installation, port 443
uses a **self-signed** certificate (browsers show a warning).

### With your own certificate (no reverse proxy)

Everything is done in the web interface, **HTTPS / Certificate** tab (see
`ADMINISTRATION.md` §6): no file to copy on the nodes, no restart.

1. Make sure the portal's name (DNS) points to the virtual IP (or to the node).
2. Open `https://<name>/admin` and upload the certificate: PEM files (certificate
   with its intermediate certificates, and key) or a PFX / P12 file.
3. Set `APP_BASE_URL=https://<name>` in the `.env` of every node, declare the new
   callback URL in the identity provider, then recreate the app container with
   `sudo docker compose up -d --force-recreate app` (a `restart` does not re-read
   `.env`; `sh ops/doctor.sh` warns when the running value differs).
4. Enable **Redirect HTTP to HTTPS** (only possible from an HTTPS page). When
   everything works, **HSTS** can be enabled as well.

The certificate is stored in the database (private key encrypted with
`APP_SECRET_KEY`) and each node hands it to its own HAProxy within about
10 seconds. A node that starts later receives it the same way.

If the redirect locks you out: `ops/admin.sh https-redirect off` on any node.
Browsers that received HSTS keep requiring HTTPS: repair the certificate.

### HTTPS published on another port

When port 443 of the public address already serves another application, forward
another port to port 443 of the portal (for example 8443 → `<VIP_IP>:443`), then:

- set **Public HTTPS port** to that port in the HTTPS tab, from a page opened on
  `https://<name>:8443/admin`, before enabling the redirect;
- include the port in `APP_BASE_URL` (`https://<name>:8443`), then recreate the
  container on every node (`sudo docker compose up -d --force-recreate app`), and
  declare the callback URLs with the port on the identity provider. Without the
  port, SSO sends the browser back to port 443. The HTTP → HTTPS redirect is a
  separate setting (**Public HTTPS port**);
- if the other application sends **HSTS** for the same name (or a parent domain
  does), browsers apply it to every port: the portal then needs a certificate
  they trust, or another name.

### Behind a reverse proxy (NGINX, Traefik, F5…)

Point the proxy to `<VIP_IP>:80` (or `<IP>:80` in standalone mode). It must send
the header `X-Forwarded-Proto: https`: session cookies are then marked secure.
Set `APP_BASE_URL` to the public `https://` address. The certificate and HSTS are
managed on the proxy; nothing to upload in the portal.

---

## 4. Operation

```bash
# Logs (all services, or a single one)
sudo docker compose logs -f
sudo docker compose logs -f app

# Update after changing the code
sudo docker compose up -d --build

# Stop (data stays in the Docker volumes)
sudo docker compose down
```

### Updating a cluster (one node at a time)

> 🛑 **Never stop 2 nodes at the same time.** With a single node left, etcd loses
> quorum: the database becomes read-only and the application stops working.
> **Never use `down -v`**: it erases the node's data.

**Order: both replicas first, the leader last**, after moving the leader role. The
order depends on the database role, not on the VRRP priority or the virtual IP.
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
> open `http://<NODE_IP>:3000`.

> Commands run "from the parent folder" start from the folder that **contains**
> `crispy/` (for example `/opt/portal/`).

#### Step 1 — Note the roles *(any node, in `crispy/`)*

```bash
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
Expected: 1 `Leader` and 2 `Replica` `streaming`, zero lag. Otherwise, do not
start. **Note which node is the leader.**

#### Step 2 — Copy the new archive *(all 3 nodes)*

Copy `crispy-portal-X.Y.Z.tar.gz` (the version to install) into the parent folder
and compare its `sha256sum` with the fingerprint provided. Do not extract it yet.
Keep the archives of previous versions.

#### Step 3 — Back up *(the leader, in `crispy/`)*

```bash
sh ops/backup.sh
```
Also export the configuration from the web interface (Backup tab).


#### Steps 4, 5 and 7 — Update a node *(one at a time)*

**a. Restore point** — from the parent folder (the archive contains secrets):

```bash
(umask 077; tar czf before-update.tar.gz crispy)
sudo docker tag crispy-portal:latest crispy-portal:previous
sudo docker tag crispy-portal-patroni:latest crispy-portal-patroni:previous
```

**b. Deploy the new code** — from the parent folder (`.env` and `backups/` are
kept):

```bash
tar xzf crispy-portal-X.Y.Z.tar.gz        # replace X.Y.Z
cd crispy
chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh   # HAProxy runs unprivileged
sh ops/check-env.sh .env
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
sh ops/install.sh status
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
⏳ **Wait a little before concluding.** After the restart, the node needs some time
to come back: just after `up -d`, `status` can report it as not ready, and
`patronictl` may not show the final state yet. Run the two commands again until the
result is the expected one. If it still is not after several minutes, look at the
logs (`sudo docker compose logs --tail=50`).

Expected: all 3 nodes ready, 1 Leader and 2 Replica `streaming`. Otherwise, do not
continue.

#### Step 6 — Switch the leader role *(a node already updated)*

Do this after both replicas, before touching the former leader.

```bash
# Choose a node that is already updated (interactive questions)
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml switchover
```
Check with `list`, then perform step 7 on the former leader.

#### Step 8 — Check everything

- `sh ops/smoke.sh http://<VIP_IP>`;
- **Cluster** card in the web interface: "Operational";
- sign in, display and edit a tile.

#### Rollback *(on the affected node)*

```bash
cd crispy && sudo docker compose down              # WITHOUT -v
cd .. && tar xzf before-update.tar.gz              # restores the previous folder
sudo docker tag crispy-portal:previous crispy-portal:latest
sudo docker tag crispy-portal-patroni:previous crispy-portal-patroni:latest
cd crispy && sudo docker compose up -d             # without --build
```
> If the new version changed the database schema (`migration_applied` message in
> the application logs), going back to the previous code is not enough: the backup
> must be restored as well (section 5).

#### Special case: moving to the assistant's keepalived configuration

Only for a cluster whose keepalived was configured by hand. Do it once, **after**
the 3 nodes have been updated.

1. Generate a value (`openssl rand -hex 4`) and add the same
   `VRRP_AUTH_PASS=…` line to the `.env` of the 3 nodes.
2. On the **two nodes that do not hold** the virtual IP:
   `sudo systemctl stop keepalived`.
3. On the node that holds it: `sh ops/install.sh vip` (short interruption of the
   IP).
4. Then run the same command on the other two.
5. Check that **only one** node holds the IP: `ip -br a show <interface>`.

### Failover test (HA)

```bash
# Stop the primary (e.g. node2)
sudo docker compose stop patroni               # on node2

# Another node is promoted within about 30 s
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# The app keeps answering through the VIP
curl http://<VIP_IP>/healthz

# Bring the former primary back as a replica
sudo docker compose start patroni              # on node2
```

---

## 5. Backup and restore

**Configuration export** (Backup tab of the interface): produces a `.json.enc`
file encrypted with `APP_SECRET_KEY` (tiles, categories, groups, appearance, SSO
configuration). Restoring it requires **the same `APP_SECRET_KEY`**. It does not
contain the audit log.

**Full snapshot of the PostgreSQL volume** (disaster recovery). PostgreSQL must be
**stopped** during the copy: copying the files of a running database produces an
archive that may be unusable.

- **1 node**: the portal is unavailable during the copy.
- **3 nodes**: run the procedure on a **replica**, never on the primary (stopping
  it would trigger a failover). To identify it:
  `sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list`

> **Check the volume name first** with `sudo docker volume ls`. The Compose
> project name is `crispy`, whatever the folder name, so the volume is called
> `crispy_pg_data`. An older installation whose `.env` contains
> `COMPOSE_PROJECT_NAME` has volumes named `<COMPOSE_PROJECT_NAME>_pg_data`: in
> that case, replace `crispy_pg_data` below. With a name that does not exist,
> Docker creates an empty volume and the archive contains no data, without any
> error message.

From the project folder:

```bash
mkdir -p backups
sudo docker compose stop -t 120 patroni      # clean PostgreSQL shutdown
sudo docker run --rm -v crispy_pg_data:/data:ro -v "$(pwd)/backups":/backup alpine \
  tar czf /backup/pg-backup-$(date +%F).tar.gz -C /data .
sudo docker compose start patroni            # run this even if the copy failed
```

The archive contains the whole database: protect it like the `.env` file. For a
backup without interruption, use `ops/backup.sh` (see `OPERATIONS.md`).

**Check your backups**: `ops/restore.sh --test <backup.sql.gz>` restores a dump
made by `ops/backup.sh` into a temporary database and deletes it afterwards,
without touching current data (see `OPERATIONS.md`).

---

## 6. Troubleshooting (runbook)

The volume names below assume the default project name `crispy` (see section 5).

**etcd does not form the cluster**
```bash
ping <NODE2_IP>                     # connectivity between nodes, from node1
sudo docker compose logs etcd

# Health of a member (distroless image → etcdctl, not curl)
sudo docker compose exec etcd etcdctl endpoint health
sudo docker compose exec etcd etcdctl member list   # list the known members

# Corrupted volumes → reset (Patroni will recreate the data)
sudo docker compose down
sudo docker volume rm crispy_etcd_data   # on the 3 nodes
# (ETCD_INITIAL_CLUSTER_STATE=new is the default value)
```

**Patroni refuses to start**
```bash
sudo docker compose logs patroni
curl http://<NODE_IP>:8008/health    # {"state":"running",...}
curl http://<NODE_IP>:8008/primary   # 200 = primary, 503 = replica

# Leftovers from a previous deployment
sudo docker volume rm crispy_pg_data   # on the affected node
```

**The app cannot write to the database**
```bash
# Find the primary among the 3 nodes
for ip in <NODE1_IP> <NODE2_IP> <NODE3_IP>; do
  echo -n "$ip: "; curl -so /dev/null -w "%{http_code}\n" http://$ip:8008/primary
done
# Only the primary returns 200
```

**HAProxy does not start ("could not resolve address")**
```bash
sudo docker compose logs haproxy
```
HAProxy resolves backend names at startup. The `app` backend uses Docker's
internal DNS through the `resolvers docker` section + `init-addr none` in
`ha/haproxy.cfg`: without them, HAProxy refuses to start until the `app` container
is up. Do not remove these directives.

**HAProxy restarts in a loop ("Permission denied")**
HAProxy runs as an unprivileged user. The files mounted into the container must be
readable:
```bash
chmod a+r ha/haproxy.cfg ha/haproxy-entrypoint.sh
sudo docker compose up -d haproxy
```

**The VIP does not move**
```bash
journalctl -u keepalived -f          # on the affected node
curl -sf http://localhost/healthz    # must answer 200
ip addr show | grep <VIP_IP>
# If the VIP is assigned but unreachable → check the NSX-T Address Bindings (§2.7)
```

**Application problems** (SSO login, groups, cookies, uploads): see
`ADMINISTRATION.md` § Common troubleshooting.
