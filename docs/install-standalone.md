# Standalone installation (1 node)

The simplest option — do this first to validate the installation. Read
[How it works](README.md#how-it-works) before starting. For three servers, see
[Cluster installation](install-cluster.md).

## Contents

- [Prerequisites](#prerequisites)
- [Installation with the assistant (recommended)](#installation-with-the-assistant-recommended)
- [`.env` variables](#env-variables)
- [First login](#first-login)
- [Next steps](#next-steps)

---

## Prerequisites

The server needs at least **2 vCPU, 2 GB of memory and 15 GB for Docker**: see
[System requirements](requirements.md).

```bash
# Docker + Docker Compose v2
curl -fsSL https://get.docker.com | sh
```

`curl` and `iproute2` must be present on the host (used by `ops/install.sh`).
Docker commands are run with `sudo` (see
[Docker without the docker group](README.md#docker-without-the-docker-group)).

## Installation with the assistant (recommended)

```bash
sh ops/install.sh init     # answer "1" to the number of nodes
sh ops/install.sh start    # checks, starts, then follows the startup
```

`init` generates the secrets and passwords and writes `.env`. Docker commands ask
for confirmation before using `sudo`.

The application is then available at **`http://<VM-IP>`** and
**`https://<VM-IP>`** (self-signed certificate until you upload yours, see
[HTTPS](https.md)).

**Manual installation** (without the assistant): `cp .env.example .env`, fill in
the variables (next section), run `sh ops/check-env.sh .env`, then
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

> **Warning — never change these once in production:**
> `SESSION_SECRET` (logs everyone out) and above all `APP_SECRET_KEY`
> (makes configuration exports and already encrypted SSO secrets unreadable).

Generate strong secrets:

```bash
openssl rand -hex 32   # one value for SESSION_SECRET, another for APP_SECRET_KEY
```

> **Changing `.env` later.** The containers read `.env` only when they are
> created: after a change, run `sudo docker compose up -d --force-recreate app`.
> A `restart` keeps the old values. `sh ops/doctor.sh` warns when the running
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
5. Remove `ADMIN_BOOTSTRAP_PASSWORD` from `.env`, then run
   `sudo docker compose up -d` to reload

The `.env` account is created only while no local administrator exists: changing
these variables later has no effect. Further accounts are created in the
**Local accounts** screen. The one-time codes depend on the time: keep the nodes
synchronised (NTP).

## Next steps

- Your own certificate: [HTTPS](https.md).
- Daily backups: `sudo ops/install-cron.sh` (see [Backup and restore](backup-restore.md)).
- Installing a new version later: [Updating](updating.md).
