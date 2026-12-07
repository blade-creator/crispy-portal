# Crispy Portal documentation

Start with [How it works](#how-it-works), then follow the guide that matches what
you want to do.

| I want to… | Guide |
|---|---|
| Install the portal on one server | [Standalone installation](install-standalone.md) |
| Install the portal on three servers (high availability) | [Cluster installation](install-cluster.md) |
| Use my own certificate, a reverse proxy or another HTTPS port | [HTTPS](https.md) |
| Configure SSO, tiles, appearance, local accounts | [Administration (web interface)](administration.md) |
| Install a new version, update the images, follow the CVEs | [Updating](updating.md) |
| Back up, check a backup, restore | [Backup and restore](backup-restore.md) |
| Understand and fix a problem | [Troubleshooting](troubleshooting.md) |
| Know what each `ops/` script does | [Script reference](scripts.md) |

Version history and upgrade notes: [CHANGELOG.md](../CHANGELOG.md).

## Contents

- [How it works](#how-it-works)
  - [Two modes](#two-modes)
  - [Getting the files onto the servers](#getting-the-files-onto-the-servers)
  - [Docker without the `docker` group](#docker-without-the-docker-group)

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
files to each server (they may be on a separate network), then:

```bash
sha256sum -c crispy-portal-X.Y.Z.tar.gz.sha256   # must print "OK"
tar xzf crispy-portal-X.Y.Z.tar.gz
cd crispy
```

All commands in this documentation are run from that `crispy/` folder, unless
stated otherwise.

### Docker without the `docker` group

The user is **not** added to the `docker` group: being a member is equivalent to
having root access on the machine. Docker commands are therefore prefixed with
`sudo` throughout this documentation.
