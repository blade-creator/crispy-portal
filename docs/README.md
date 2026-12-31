# Crispy Portal documentation

Start with [How it works](#how-it-works), then follow the guide that matches what
you want to do.

| I want to… | Guide |
|---|---|
| Choose the servers (processor, memory, disk) | [System requirements](requirements.md) |
| Install the portal on one server | [Standalone installation](install-standalone.md) |
| Install the portal on three servers (high availability) | [Cluster installation](install-cluster.md) |
| Know which ports and addresses to open in the firewall | [Network flows](network.md) |
| Use my own certificate, a reverse proxy or another HTTPS port | [HTTPS](https.md) |
| Configure SSO, tiles, appearance, local accounts | [Administration (web interface)](administration.md) |
| Manage tiles and categories from scripts or tools (REST API) | [Public API](api.md) |
| Install a new version, update the images, follow the CVEs | [Updating](updating.md) |
| Back up, check a backup, restore | [Backup and restore](backup-restore.md) |
| Understand and fix a problem | [Troubleshooting](troubleshooting.md) |
| Know what each `ops/` script does | [Script reference](scripts.md) |

Version history and upgrade notes: [CHANGELOG.md](../CHANGELOG.md).

## Contents

- [How it works](#how-it-works)
  - [Two modes](#two-modes)
  - [Getting the files onto the servers](#getting-the-files-onto-the-servers)
  - [Commands are run with `sudo`](#commands-are-run-with-sudo)

---

## How it works

There is **only one** `docker-compose.yml` file. Its behaviour is driven entirely
by the `.env` file. The start command is **always the same**:

```bash
sudo docker compose up -d --build
```

Compose starts 4 containers on each machine:

| Container | Role | Image | Port |
|-----------|------|-------|------|
| `haproxy` | Single entry point (web + database routing) | `haproxy:3.2-alpine` | **80** and **443** ← this is where you connect |
| `app`     | The application (Node + React interface) | built locally | 3000 (between the nodes) |
| `patroni` | PostgreSQL 16 managed for high availability | built locally (based on `postgres:16`) | 5432, 8008 (between the nodes) |
| `etcd`    | Cluster coordination (primary election) | `quay.io/coreos/etcd` (official) | 2379, 2380 (between the nodes) |

The ports "between the nodes" are published on the node's address: in a cluster,
reserve them to the nodes with the firewall (see
[Ports between the nodes](install-cluster.md#ports-between-the-nodes)). A short
`etcd-perms` container also runs at each start, prepares the etcd folder, then
stops.

> **Note — etcd image.** The **official** `quay.io/coreos/etcd` image is used
> (not Bitnami, whose free tags were withdrawn in 2025). It is *distroless*: it
> contains no shell and no `curl`. Query it with `etcdctl` (see
> [Troubleshooting](troubleshooting.md#cluster-runbook)).

> **Note — why HAProxy even in standalone mode?**
> So that moving from standalone to HA changes **nothing** in the application
> configuration: it always talks to `haproxy`, which routes to the right database.
> One design, two sizes.

### Two modes

Selected by `.env` alone:

| Mode | Condition in `.env` | Intended for |
|------|---------------------|--------------|
| **Standalone** (1 node) | `NODE2_IP` / `NODE3_IP` absent | Development, testing, small site |
| **HA** (3 nodes) | `NODE2_IP` + `NODE3_IP` set | Production, fault tolerance |

### Getting the files onto the servers

The simplest: `curl -fsSL https://crispyportal.com/install.sh | sudo sh` on each
server downloads, checks and installs the latest version (see
[Installation with one command](install-standalone.md#installation-with-one-command-recommended)).
Without internet access from the servers, or to do it by hand:

Each version is published on the
[Releases](https://github.com/blade-creator/crispy-portal/releases) page as the
archive `crispy-portal-X.Y.Z.tar.gz`, where `X.Y.Z` is the version number, with
its fingerprint `crispy-portal-X.Y.Z.tar.gz.sha256`. Git is not needed. Copy both
files to each server (they may be on a separate network), then extract the
archive in a folder of root, `/opt/crispy-portal` (see
[why](#commands-are-run-with-sudo)):

```bash
sha256sum -c crispy-portal-X.Y.Z.tar.gz.sha256   # must print "OK"
sudo mkdir -p /opt/crispy-portal
sudo cp crispy-portal-X.Y.Z.tar.gz crispy-portal-X.Y.Z.tar.gz.sha256 /opt/crispy-portal/
cd /opt/crispy-portal
sudo tar xzf crispy-portal-X.Y.Z.tar.gz
cd crispy
```

All commands in this documentation are run from that `crispy/` folder
(`/opt/crispy-portal/crispy`), unless stated otherwise.

### Commands are run with `sudo`

Every command of this documentation that touches the installation is run with
`sudo`: `sudo sh ops/<script>.sh`, `sudo docker compose …`, `sudo tar …`. The
same commands then work for everyone, whatever the account and the way the
portal was installed.

Why:
- **The installation belongs to root.** `install.sh` installs it as root, and
  the `.env` file, which holds every secret, can only be read by root (mode
  `600`). An ordinary account can neither read it nor write the backups.
- **The scripts already run as root** when the update, the nightly backup
  (root's crontab) and `install.sh` start them.
- **No `docker` group.** Being a member of the `docker` group is equivalent to
  having root access on the machine, without the password and the trace that
  `sudo` gives. The user is therefore not added to it.

What keeps it safe: since the scripts run as root, nobody else may change them.
- The installation folder and its files **belong to root** and only root can
  write to them. The files that hold secrets can only be read by root: `.env`
  and its copies, `cluster.env` (delete it once the nodes have joined) and the
  database backups in `backups/`.
- The folder holds **no symbolic link** (the release has none): root must not
  follow a link to a system file when it sets owners and permissions.
- **Every parent folder belongs to root** too: otherwise its owner could rename
  the installation and put another one in its place. Install under `/opt`
  (`/opt/crispy-portal/crispy` by default), never in a home folder such as
  `/home/<user>/`.

`install.sh` refuses to install or update in a folder that is not safe, before
changing anything, and sets the owner and the permissions at each installation
and update.
`sudo sh ops/install-cron.sh` refuses to schedule the backup in such a folder,
and `sudo sh ops/doctor.sh` checks it all (section **Permissions**). An
installation made in a home folder before 1.14.2 must be moved before its next
update, without losing data: see
[Moving the installation to a safe folder](updating.md#moving-the-installation-to-a-safe-folder).

`sudo` must be installed, also when you work as root (`apt-get install sudo` on
a minimal Debian): the scripts use it for Docker.
