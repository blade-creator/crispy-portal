# Standalone installation (1 node)

The simplest option — do this first to validate the installation. Read
[How it works](README.md#how-it-works) before starting. For three servers, see
[Cluster installation](install-cluster.md).

## Contents

- [Prerequisites](#prerequisites)
- [Installation with one command (recommended)](#installation-with-one-command-recommended)
- [Installation from the archive](#installation-from-the-archive)
- [`.env` variables](#env-variables)
  - [Optional variables](#optional-variables)
- [First login](#first-login)
- [Next steps](#next-steps)

---

## Prerequisites

The server needs at least **2 vCPU, 2 GB of memory and 15 GB for Docker**: see
[System requirements](requirements.md). Allow several minutes for the first
installation, more on a slow disk
([installation time](requirements.md#installation-time)).

With the [one-command installation](#installation-with-one-command-recommended),
Docker is installed for you if it is missing (after your confirmation). For an
installation from the archive, install it first:

```bash
# Docker + Docker Compose v2
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
```

`curl` and `iproute2` must be present on the host (used by `ops/install.sh`), and
`python3` for the diagnosis and the vulnerability scan (`ops/doctor.sh`,
`ops/scan.sh`).
Docker commands are run with `sudo` (see
[Commands are run with sudo](README.md#commands-are-run-with-sudo)).

> **Behind a firewall?** The addresses and ports to open are listed in
> [Network flows](network.md). Ports 2379, 2380, 5432, 8008 and 3000 of the server
> must not be reachable from the network: see
> [Ports to keep closed](network.md#ports-to-keep-closed).

## Installation with one command (recommended)

```bash
curl -fsSL https://crispyportal.com/install.sh | sudo sh
```

Or in two steps, to read the script before running it:

```bash
curl -fsSLO https://crispyportal.com/install.sh
less install.sh
sudo sh install.sh
```

`https://crispyportal.com/install.sh` leads to the `install.sh` of the
[latest release](https://github.com/blade-creator/crispy-portal/releases/latest);
`https://github.com/blade-creator/crispy-portal/releases/latest/download/install.sh`
is the same file.

The script:
1. checks `curl`, `tar`, Docker and Docker Compose v2. When Docker is missing,
   it offers to install it with Docker's official script (`get.docker.com`);
2. downloads `crispy-portal-X.Y.Z.tar.gz` and its `.sha256` file, and refuses an
   archive that does not match its fingerprint. The archive is kept next to the
   installation folder;
3. extracts it into `/opt/crispy-portal/crispy` and writes that folder into
   `/etc/crispy-portal.conf`, so that the next run finds it;
4. asks whether this server is a single server (or the first node of a cluster),
   or node 2 or 3 of a cluster, then runs the assistant below (`init` or `join`,
   then `start`; for a cluster also `vip` and `firewall`).

| Option | Effect |
|---|---|
| `--dir DIR` | Installation folder (default `/opt/crispy-portal/crispy`). It and its parent folders must belong to root: a home folder is refused |
| `--version X.Y.Z` | Version to install (default: the latest release) |
| `--join FILE` | Node 2 or 3 of a cluster: the `cluster.env` created by the first node |
| `--force` | Install again the same or an older version |
| `--yes` | Answer yes to the confirmations (updates run without a terminal) |

With `curl … | sudo sh`, options go after `-s --`:
`curl -fsSL https://crispyportal.com/install.sh | sudo sh -s -- --dir /srv/crispy`.

**To update**, run the same command again: see [Updating](updating.md).

## Installation from the archive

Download `crispy-portal-X.Y.Z.tar.gz` and its `.sha256` file from the
[Releases](https://github.com/blade-creator/crispy-portal/releases) page, then
extract it in a folder of root (never in a home folder: see
[why](README.md#commands-are-run-with-sudo)):

```bash
sha256sum -c crispy-portal-X.Y.Z.tar.gz.sha256   # must print "OK"
sudo mkdir -p /opt/crispy-portal
sudo cp crispy-portal-X.Y.Z.tar.gz crispy-portal-X.Y.Z.tar.gz.sha256 /opt/crispy-portal/
cd /opt/crispy-portal && sudo tar xzf crispy-portal-X.Y.Z.tar.gz && cd crispy
sudo sh ops/install.sh init     # answer "1" to the number of nodes
sudo sh ops/install.sh start    # checks, starts, then follows the startup
```

`init` generates the secrets and passwords and writes `.env`, readable by root
only.

The application is then available at **`http://<VM-IP>`** and
**`https://<VM-IP>`** (self-signed certificate until you upload yours, see
[HTTPS](https.md)).

**Manual installation** (without the assistant): `cp .env.example .env`, fill in
the variables (next section), run `sudo sh ops/check-env.sh .env`, then
`sudo docker compose up -d --build`.

## `.env` variables

**Application** — required in every mode:

| Variable | Role |
|----------|------|
| `SESSION_SECRET` | Signs session cookies (≥ 32 random characters) |
| `APP_SECRET_KEY` | AES-256 encryption of the secrets in the database and of exports |
| `ADMIN_BOOTSTRAP_EMAIL` | Email of the first local administrator |
| `ADMIN_BOOTSTRAP_PASSWORD` | Its temporary password (used once, then removable) |
| `NODE_ENV=production` | Enables the strict security checks |
| `SECURE_COOKIES` | Optional: cookies are secure automatically over HTTPS; `true` forces it |
| `APP_BASE_URL` | Public URL, required for SSO callbacks. Include the port when it is not 443 (`https://name:8443`) |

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

The cluster variables (virtual IP, `VRRP_*`, `FIREWALL_ALLOW`) are described in
[Cluster installation](install-cluster.md).

### Optional variables

Settings you may change, on every node:

| Variable | Default | Role |
|----------|---------|------|
| `SESSION_MAX_AGE_HOURS` | `8` | A session ends after this many hours without activity (each request starts the count again). Administrators have shorter limits, set in the interface: see [Administrators' session](administration.md#administrators-session) |
| `NODE1_NAME` … `NODE3_NAME` | empty | Names of the nodes shown in the **System** screen, above their address (written by the assistant) |
| `OIDC_DEBUG_CLAIMS` | off | `1` writes the groups received from the OIDC provider in the application logs. For troubleshooting only, then remove it |
| `TRUSTED_PROXIES` | empty | Behind a reverse proxy: its addresses or networks, comma-separated, so that the portal sees the visitors' addresses (see [HTTPS](https.md#behind-a-reverse-proxy-nginx-traefik-f5)) |

Set by the assistant, **do not change them** once the portal is installed: the
database already uses them, and some scripts expect the default values.

| Variable | Default |
|----------|---------|
| `POSTGRES_DB`, `POSTGRES_USER` | `dashboard` |
| `PATRONI_SCOPE` | `crispy-portal-cluster` |
| `PATRONI_SUPERUSER_USERNAME`, `PATRONI_REPLICATION_USERNAME` | `postgres`, `replicator` |
| `PATRONI_SUPERUSER_PASSWORD`, `PATRONI_REPLICATION_PASSWORD` | the values of `POSTGRES_SUPERUSER_PASSWORD` and `POSTGRES_REPL_PASSWORD` |
| `PATRONI_RESTAPI_PASSWORD` | derived from `POSTGRES_SUPERUSER_PASSWORD` |
| `ETCD_INITIAL_CLUSTER_STATE` | `new` |

> **Warning — never change these once in production:**
> `SESSION_SECRET` (logs everyone out) and above all `APP_SECRET_KEY`
> (makes configuration exports and already encrypted SSO secrets unreadable).

Generate strong secrets:

```bash
openssl rand -hex 32   # one value for SESSION_SECRET, another for APP_SECRET_KEY
```

> **Changing `.env` later.** The containers read `.env` only when they are
> created: after a change, run `sudo docker compose up -d --force-recreate app`.
> A `restart` keeps the old values. `sudo sh ops/doctor.sh` warns when the running
> `APP_BASE_URL` differs from the file.

> ⚠ **If the deployment fails**, erase the data before trying again: see
> [If a first deployment fails](install-cluster.md#if-a-first-deployment-fails).

## First login

1. Open `http://<VM-IP>/debug-admin` (or click **"Initial setup (local admin)"**)
2. Sign in with `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD`
3. Choose your own password and set up two-step verification with an
   authenticator app; keep the 10 recovery codes in a safe place
4. Configure SSO (**Authentication** screen — see
   [Administration](administration.md#authentication-sso)), with at least one
   **admin group**
5. Remove `ADMIN_BOOTSTRAP_PASSWORD` from `.env` (on every node, in a cluster),
   then run `sudo docker compose up -d` to apply it

The `.env` account is created only while no local administrator exists: changing
these variables later has no effect. Further accounts are created in the
**Local accounts** screen. The one-time codes depend on the time: keep the nodes
synchronised (NTP).

## Next steps

- Your own certificate: [HTTPS](https.md).
- Daily backups: `sudo sh ops/install-cron.sh` (see [Backup and restore](backup-restore.md)).
- Installing a new version later: [Updating](updating.md).
