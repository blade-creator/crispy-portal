# Cluster installation (3 nodes, high availability)

For production: the portal keeps working when one of the three servers stops.
Read [How it works](README.md#how-it-works) first. To try the portal on a single
server, see [Standalone installation](install-standalone.md).

## Contents

- [Architecture](#architecture)
- [Prerequisites on each node](#prerequisites-on-each-node)
- [Ports between the nodes](#ports-between-the-nodes)
- [Create the configuration](#create-the-configuration)
  - [Copying cluster.env](#copying-clusterenv)
- [Start the cluster](#start-the-cluster)
- [If a first deployment fails](#if-a-first-deployment-fails)
- [Check the cluster](#check-the-cluster)
- [Virtual IP (keepalived)](#virtual-ip-keepalived)
- [Firewall for the cluster ports](#firewall-for-the-cluster-ports)
- [Failover test](#failover-test)
- [Next steps](#next-steps)

---

## Architecture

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

## Prerequisites on each node

Each node needs at least **2 vCPU, 2 GB of memory and 15 GB for Docker**: see
[System requirements](requirements.md). With a single vCPU, the update and scan
scripts slow the portal down enough for keepalived to move the virtual IP.

```bash
# Docker + Docker Compose v2 (without adding to the docker group)
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh

# keepalived — installed on the host (not in Docker); python3 is for ops/doctor.sh
sudo apt-get install -y keepalived curl python3

# Check that ports 80 and 443 are free
sudo ss -tlnp | grep -E ':(80|443) ' || echo "ports 80 and 443 are free"
```

## Ports between the nodes

| Port | Protocol | Use |
|------|----------|-----|
| 80, 443 | TCP | HAProxy — incoming web traffic (VIP) |
| 3000 | TCP | App — load balancing between nodes |
| 5432 | TCP | PostgreSQL — replication + HAProxy checks |
| 8008 | TCP | Patroni REST API — HAProxy health checks |
| 2379, 2380 | TCP | etcd — client / peer |
| — | VRRP (IP protocol 112) | keepalived: advertisements of the virtual IP, sent to the other nodes |

Ports 3000, 5432, 8008, 2379 and 2380 must only be reachable by the nodes:
Patroni and etcd act on the database for anyone who can reach them. Docker
publishes these ports **around** `ufw` and the host's usual rules, so a host
firewall does not protect them: use `sudo sh ops/install.sh firewall` (see
[Firewall for the cluster ports](#firewall-for-the-cluster-ports)).

The other flows (users, identity provider, Internet for the updates):
[Network flows](network.md).

## Create the configuration

**With one command** (recommended): on node 1, run
`curl -fsSL https://crispyportal.com/install.sh | sudo sh`, answer "1" (first
node), then `3` to the number of nodes. It creates `cluster.env` in the
installation folder (`/opt/crispy-portal/crispy/` by default), then shows the
commands to copy it (see [Copying cluster.env](#copying-clusterenv)). On nodes
2 and 3, run:
`curl -fsSL https://crispyportal.com/install.sh | sudo sh -s -- --join ~/cluster.env`.
The script then starts each node and offers the virtual IP and the firewall.
Details: [Installation with one command](install-standalone.md#installation-with-one-command-recommended).

**From the archive**: extract it on the 3 nodes (`cd crispy`), then:

**On node 1:**

```bash
sudo sh ops/install.sh init     # answer "3" to the number of nodes
```

The assistant asks once for the names, the addresses, the administrator account
and the entry point (virtual IP or external load balancer). It generates the
secrets and builds the etcd lists.

**On nodes 2 and 3**, once `cluster.env` is copied (next section):

```bash
sudo sh ops/install.sh join ~/cluster.env   # recognises the node by its address
```

### Copying cluster.env

`cluster.env` contains every secret, and only root can read it. On node 1, make
a copy that only your account can read, send it, then delete every copy:

```bash
(umask 077; sudo cat cluster.env > ~/cluster.env)   # from the installation folder
scp ~/cluster.env <user>@<IP2>:
scp ~/cluster.env <user>@<IP3>:
rm ~/cluster.env
```

> 🔒 Once nodes 2 and 3 have joined, **delete every copy**: `rm ~/cluster.env`
> on nodes 2 and 3, and `sudo rm cluster.env` in the installation folder of
> node 1. Each `.env` is then sufficient.

**Manual configuration**: only `NODE_NAME`, `NODE_IP`, `VRRP_PRIORITY`
(101, 100, 99) and `VRRP_INTERFACE` differ from one node to another. All other
variables are **identical on the 3 nodes** (see `.env.example` and the variables
of the [standalone installation](install-standalone.md#env-variables)). Check
with `sudo sh ops/check-env.sh .env`.

> `SESSION_SECRET` and `APP_SECRET_KEY` must be **identical on the 3 nodes** and
> never change.

## Start the cluster

> **Moving from a standalone installation to a cluster.** The existing node keeps
> a single-member etcd, and `ETCD_INITIAL_CLUSTER` is ignored on existing data. If
> there is nothing to keep, erase the node's volumes before starting:
> `sudo docker compose down -v` (**erases the database**; export the configuration
> from the web interface first if needed).

```bash
# On each node, in any order
sudo sh ops/install.sh start
```

The nodes can be started **at any time**: each service waits for the others by
itself. The cluster forms as soon as 2 nodes out of 3 are reachable (quorum); the
third one then joins.

`start` checks the node (ports, `.env`, network, leftover data), starts it, then
shows what is missing for each node. `Ctrl-C` does not stop the stack;
`sudo sh ops/install.sh status` shows the state again at any time.

What happens automatically:

1. `etcd` starts and waits for its peers → cluster formed at quorum (2/3)
2. `patroni` waits for etcd, initialises Postgres on one node and elects a primary
3. The other nodes synchronise through streaming replication
4. `haproxy` routes the database to the primary and balances web traffic across
   the apps
5. `app` waits for the database (`waiting_for_database` message), then starts

The first sign-in is the same as in standalone mode: see
[First login](install-standalone.md#first-login).

## If a first deployment fails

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
sudo nano .env
sudo sh ops/check-env.sh .env

# In a cluster: this fingerprint must be IDENTICAL on the 3 nodes
sudo grep -vE '^(NODE_NAME|NODE_IP|VRRP_PRIORITY|VRRP_INTERFACE)=|^[[:space:]]*(#|$)' .env | sort | sha256sum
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
> back up (`sudo sh ops/backup.sh`) and follow [Troubleshooting](troubleshooting.md).

## Check the cluster

```bash
# Container status
sudo docker compose ps

# Patroni cluster — must show 1 Leader + 2 Replica
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# The application answers
curl http://<NODE_IP>/healthz
```

The **System** screen of the web interface also shows the cluster state: mode,
leader, etcd quorum, and the state of the application, etcd and the database on
each node. The keepalived virtual IP is not checked there.

## Virtual IP (keepalived)

Two options:

- **External load balancer** (NSX-T, F5…): it balances across port 80 (or 443,
  in TCP mode) of the 3 nodes, checks `/healthz`, and **nothing is installed on the nodes**.
- **keepalived on the nodes**, configured by the assistant, on each of the 3:

```bash
sudo sh ops/install.sh vip              # shows the configuration and asks for confirmation
sudo sh ops/install.sh vip --print-only # runs nothing: manual method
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

> **Cluster configured before the assistant existed**: see
> [Moving to the assistant's keepalived configuration](updating.md#moving-to-the-assistants-keepalived-configuration).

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

## Firewall for the cluster ports

On **each of the 3 nodes**, once the cluster is running:

```bash
sudo sh ops/install.sh firewall           # shows the allowed addresses, asks for confirmation
sudo /usr/local/sbin/crispy-firewall status   # packet counters of the rules
```

Ports 2379, 2380, 8008, 5432 and 3000 of the node then only accept new
connections from the 3 nodes (`NODE1_IP` … `NODE3_IP`), the VIP, and the
addresses listed in `FIREWALL_ALLOW` (`.env`, comma-separated, for a monitoring
server or an admin workstation). Ports 80/443 stay open to everyone. The rules
live in Docker's `DOCKER-USER` chain (the only one Docker does not bypass); a
`crispy-firewall` systemd service puts them back at every boot, after Docker.

Run the command again on every node after changing `NODEx_IP`, `VIP_IP` or
`FIREWALL_ALLOW`: the new rules replace the old ones in place, without a moment
where the ports are open. An update with `install.sh` does it on each node by
itself. To remove everything: `sudo sh ops/install.sh firewall --remove`.

> Commands such as `curl http://<NODE_IP>:8008/health` in this documentation must
> then be run from a node, or from an address in `FIREWALL_ALLOW`.

Two other protections need no action:
- The Patroni REST API refuses changes (switchover, restart, configuration)
  without its password. The password is derived from
  `POSTGRES_SUPERUSER_PASSWORD`, or set by `PATRONI_RESTAPI_PASSWORD` (identical
  on the 3 nodes). `patronictl` inside the container uses it automatically.
- PostgreSQL accepts the superuser (`postgres`) and replication accounts only
  from the nodes and the local Docker network. The application account stays
  reachable from the network (port 5432, subject to the firewall).

## Failover test

```bash
# Stop the primary (e.g. node2)
sudo docker compose stop patroni               # on node2

# On another node: one of them is promoted within about 30 s
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# The app keeps answering through the VIP
curl http://<VIP_IP>/healthz

# Bring the former primary back as a replica
sudo docker compose start patroni              # on node2
```

## Next steps

- Your own certificate: [HTTPS](https.md).
- Daily backups: `sudo sh ops/install-cron.sh` on one node (see
  [Backup and restore](backup-restore.md)).
- Installing a new version later: [Updating a cluster](updating.md#updating-a-cluster).
