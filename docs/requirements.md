# System requirements

What each server needs, standalone or in a cluster (the same for each of the
3 nodes). Read it before choosing the virtual machines.

## Contents

- [Per server](#per-server)
- [Processor](#processor)
- [What the figures come from](#what-the-figures-come-from)
- [Heavy scripts: not on the node holding the virtual IP](#heavy-scripts-not-on-the-node-holding-the-virtual-ip)
- [Installation time](#installation-time)
- [Disk](#disk)
- [Outgoing network access](#outgoing-network-access)
- [Operating system](#operating-system)

---

## Per server

| | Minimum | Recommended |
|---|---|---|
| Processor | **2 vCPU** | 2 to 4 vCPU |
| Memory | 2 GB | 4 GB |
| Disk for Docker (`/var/lib/docker`) | 15 GB | 30 GB |
| Free disk for the project folder and `/root` | 3 GB | 5 GB |

**One vCPU is not enough**, even for a small portal: the scripts that build or
scan images (`ops/update.sh`, `ops/scan.sh`) take the whole processor for
several minutes. The portal then answers too slowly, and in a cluster keepalived
moves the virtual IP to another node (it checks every 5 seconds that the portal
answers within 3 seconds).

## Processor

On x86-64, the processor must have the **x86-64-v2** level (SSE4.2, POPCNT…):
Intel since about 2009, AMD since about 2011. Red Hat Enterprise Linux 9 asks for
the same. ARM64 is not concerned.

A recent server is not enough when the portal runs in a **virtual machine**: the
hypervisor may show it an older processor. The installer checks it first. To
check it yourself (no output means that the level is missing):

```bash
grep -m1 -o sse4_2 /proc/cpuinfo
```

| Hypervisor | What to change |
|---|---|
| Proxmox VE, QEMU/KVM | Processor type `x86-64-v2-AES` or newer, or `host`, instead of `kvm64` or `qemu64` |
| VMware | EVC mode of the cluster: "Nehalem" or newer |
| Hyper-V | Turn off the processor compatibility mode of the virtual machine |

Stop the virtual machine completely, then start it: a restart from inside is not
enough. With `host`, moving the machine to a server with a different processor
may fail: prefer `x86-64-v2-AES` when several servers share the machines.

## What the figures come from

Measured on a 3-node test cluster (1 vCPU, 2 GB, no users):

| Service | Memory at rest |
|---|---|
| PostgreSQL + Patroni | 125 MB (grows up to about 400 MB with use: `shared_buffers` is 256 MB) |
| Application | 90 MB |
| etcd | 65 MB |
| HAProxy | 25 MB |
| **Total** | **about 300 MB**, plus the system |

During `ops/scan.sh`, at least 1.1 GB of memory stayed available: memory was not
the limit, the single processor was. The memory figures with many users have
not been measured yet: take the recommended 4 GB for production.

## Heavy scripts: not on the node holding the virtual IP

The vulnerability scan (`ops/scan.sh`) and the image build of an update load
the server for several minutes. In a cluster:

- run `sudo sh ops/scan.sh` on a node that **does not hold the virtual IP**: the scan
  result is shared by all nodes, one node is enough. The script warns when it
  runs on the node that holds it;
- the update builds the images on each node (`docker compose build`, see
  [Updating a cluster](updating.md#updating-a-cluster)): on the node that holds
  the virtual IP, the portal may slow down during the build, and with a single
  vCPU the virtual IP may move to another node.

To see which node holds it: `ip -br a | grep <VIP_IP>` on each node.

## Installation time

The images are downloaded, then built on the server itself: nothing is stuck
while the lines keep moving. The first installation takes several minutes, and
mostly depends on the **speed of the disk**. On a test virtual machine with a
slow disk it took about 20 minutes, 12 of them for the packages of the
PostgreSQL image alone.

If it takes that long, look at the storage of the virtual machine first: a slow
disk also slows down the database and etcd afterwards.

## Disk

What takes space, measured on the test cluster:

| What | Size | Where |
|---|---|---|
| Docker images | about 2.3 GB | `/var/lib/docker` |
| Build cache (grows with each update) | 2 to 4 GB | `/var/lib/docker` |
| Database (volume) | 0.6 GB, grows with the audit log (kept 1 year by default) and the files of the tiles | `/var/lib/docker` |
| Container logs (3 × 10 MB per container) | 120 MB at most | `/var/lib/docker/containers` |
| Trivy vulnerability database, kept between scans | about 2 GB | `/root/.cache/trivy` |
| Image copied during a scan, deleted at the end | up to the largest image | project folder |
| Backups (30 days kept) | a few MB per day, plus 1.15 × the size of the files of the tiles in each backup | `backups/` in the project folder |

The **System** screen shows the size of the database, of the audit log and
where the container logs are (see [Administration](administration.md#system)).

The build cache and the images no longer used can be removed safely between
two updates: `sudo docker builder prune -af` and `sudo docker image prune -f`
(the next update takes a little longer). An update needs free space for about
the size of the images plus 500 MB: `install.sh` checks it before changing
anything (see [No disk space left](troubleshooting.md#no-disk-space-left)).

## Outgoing network access

The portal does not need to be reachable from the Internet. It needs outgoing
HTTPS (443) to:

| Destination | When |
|---|---|
| `registry-1.docker.io`, `quay.io` and the Docker Hub storage | Install and update: base images |
| `github.com`, `release-assets.githubusercontent.com`, `crispyportal.com` | Install and update with `install.sh`: the release archive |
| `registry.npmjs.org` | Install and update (build); `ops/scan.sh` (npm audit) |
| `dl-cdn.alpinelinux.org` | Install and update (build of the application image) |
| `deb.debian.org`, `security.debian.org`, `apt.postgresql.org`, `pypi.org`, `files.pythonhosted.org` | Install and update (build of the database image) |
| `github.com`, `release-assets.githubusercontent.com` | `ops/scan.sh`: Trivy download, once |
| `mirror.gcr.io`, `ghcr.io` | `ops/scan.sh`: Trivy vulnerability database |
| Your identity provider (OIDC / SAML) | Sign-in |
| `acme-v02.api.letsencrypt.org` (or your ACME authority) | Automatic certificate, if used |
| API of your domain host | Automatic certificate with records created by the portal, if used ([HTTPS](https.md#records-created-by-the-portal)) |

Between the nodes of a cluster: see
[Ports between the nodes](install-cluster.md#ports-between-the-nodes).

## Operating system

A 64-bit Linux (x86-64 or ARM64) with Docker Engine and Docker Compose v2;
tested on Debian. keepalived, `curl` and `iproute2` on the host for a cluster.
