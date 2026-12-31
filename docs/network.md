# Network flows

Every connection to allow for the portal, to give to whoever manages your
firewall. "Node" means a server running the portal: one in a standalone
installation, three in a cluster.

In short, for a portal used inside a company:

- users reach the portal on **443** (and 80, redirected to it);
- the nodes reach your identity provider;
- the nodes reach the Internet **only to install and update**, unless you use an
  automatic certificate or an identity provider in the cloud;
- **nothing has to be open from the Internet**. The portal sends no usage data.

## Contents

- [Diagram](#diagram)
- [To the portal](#to-the-portal)
- [From the portal, in daily use](#from-the-portal-in-daily-use)
  - [Automatic certificate, if you use it](#automatic-certificate-if-you-use-it)
- [To install and update](#to-install-and-update)
- [Between the nodes of a cluster](#between-the-nodes-of-a-cluster)
- [Ports to keep closed](#ports-to-keep-closed)
- [From the users' browsers](#from-the-users-browsers)
- [Check from a node](#check-from-a-node)

---

## Diagram

```mermaid
flowchart LR
    U([Users]) -->|"443, 80"| P["Portal<br/>(virtual IP or node)"]
    U -->|443| IdP(["Identity provider"])
    U --> Apps(["Your applications"])
    P -->|"443 (OIDC)"| IdP
    P -.->|"514 (option)"| S(["Syslog"])
    P -.->|"443 (option)"| CA(["ACME authority,<br/>domain host API"])
    P -.->|"443, 80<br/>install and update"| I(["Internet:<br/>images, packages"])
```

## To the portal

| From | To | Port | Use |
|---|---|---|---|
| Users | Virtual IP (cluster) or node | TCP 443 | The portal over HTTPS |
| Users | Virtual IP (cluster) or node | TCP 80 | Redirected to HTTPS once [the option](https.md) is on. The portal over HTTP before that |
| Administrators | Nodes | TCP 22 | SSH: installation, `ops/` scripts |
| Your reverse proxy or load balancer, if any | Nodes | TCP 80 or 443 | Traffic, and the health check `/healthz` |
| Your monitoring, if any | Virtual IP or node | TCP 80 or 443 | `/healthz`, `/readyz` (they stay on HTTP even with the redirect) |
| Your scripts using the [API](api.md), if any | Virtual IP or node | TCP 443 | `/api/v1/` |

The public HTTPS port can be another one: see
[HTTPS published on another port](https.md#https-published-on-another-port).

## From the portal, in daily use

From **each node** (any of them can do the work):

| To | Port | When |
|---|---|---|
| Your DNS server | UDP and TCP 53 | Always |
| Your time server | UDP 123 | Always: with a wrong clock, SAML sign-ins and verification codes are refused |
| Your identity provider, **OIDC** | The port of its address, usually TCP 443 | Every sign-in (discovery, keys, tokens) |
| Your identity provider, **SAML** | The port of its address, usually TCP 443 | Only to import its metadata from an address. Sign-in goes through the browser |
| Your Syslog server | UDP or TCP 514, or the port you set | If Syslog is on ([Audit](administration.md#audit)) |

### Automatic certificate, if you use it

| To (TCP 443) | When |
|---|---|
| `acme-v02.api.letsencrypt.org` (test: `acme-staging-v02.api.letsencrypt.org`), or the address of your ACME authority | Request and renewal |
| `eu.api.ovh.com`, `ca.api.ovh.com` or `api.us.ovhcloud.com` | Records created by the portal, OVHcloud (your region) |
| `api.cloudflare.com` | Records created by the portal, Cloudflare |
| `api.gandi.net` | Records created by the portal, Gandi |
| `api.hosting.ionos.com` | Records created by the portal, IONOS |

Nothing to open towards the portal: the authority reads a DNS record. The other
kinds of certificate (uploaded, or signed by
[your internal authority](https.md#with-a-certificate-from-your-internal-authority-csr))
need no flow at all: the files go through the administrator's browser.

## To install and update

From **each node**, during an installation or an update. They can be closed the
rest of the time. The images are built on the node: this is why it needs the
package repositories.

| To | Port | Use |
|---|---|---|
| `crispyportal.com`, `github.com`, `release-assets.githubusercontent.com` | TCP 443 | `install.sh` and the archive of the version |
| `registry-1.docker.io`, `auth.docker.io`, `production.cloudfront.docker.com`, `production.cloudflare.docker.com` | TCP 443 | Base images (Docker Hub) |
| `quay.io`, `cdn*.quay.io` (`cdn01.quay.io`…) | TCP 443 | etcd image |
| `registry.npmjs.org` | TCP 443 | Application packages |
| `dl-cdn.alpinelinux.org` | TCP 443 | System packages of the application image |
| `deb.debian.org`, `apt.postgresql.org` | **TCP 80** | System packages of the database image. Plain HTTP is the setting of the official image: the packages are signed, and checked |
| `pypi.org`, `files.pythonhosted.org` | TCP 443 | Patroni |
| `get.docker.com`, `download.docker.com` | TCP 443 | Only if `install.sh` installs Docker |
| The package repositories of your Linux distribution | TCP 80 or 443 | Only if keepalived has to be installed (virtual IP), and for your own system updates |

**Vulnerability scan** (`ops/scan.sh`, also offered by `ops/update.sh`), optional:

| To (TCP 443) | Use |
|---|---|
| `github.com`, `release-assets.githubusercontent.com` | Trivy, once |
| `mirror.gcr.io`, or `ghcr.io` and `pkg-containers.githubusercontent.com` | Trivy's vulnerability database |
| `registry.npmjs.org` | Check of the application packages |

> - Filter by **name**, not by address: these services change addresses often. The
>   storage names of Docker Hub and Quay also change from time to time (list
>   checked in December 2026): when an image stops downloading, look for a new
>   name in the log of the firewall.
> - A firewall that **decrypts** HTTPS must let these names through untouched:
>   the build does not know its certificate, and refuses it.
> - Prefer direct access to an outgoing proxy: the automatic certificate and the
>   import of SAML metadata do not go through one, and the rest is not tested with
>   one.

## Between the nodes of a cluster

In both directions, between the three nodes, on their own addresses (`NODE1_IP`,
`NODE2_IP`, `NODE3_IP`):

| Port | Service | Use |
|---|---|---|
| TCP 3000 | Application | HAProxy of each node shares the traffic between the nodes |
| TCP 5432 | PostgreSQL | Replication, and the applications to the primary |
| TCP 8008 | Patroni | Which node is the primary |
| TCP 2379, 2380 | etcd | Election of the primary |
| ICMP (ping) | — | Optional: checks made by the `ops/` scripts |
| VRRP (IP protocol 112, neither TCP nor UDP) | keepalived | Virtual IP, if the nodes manage it. Sent directly to the other nodes (unicast), not by multicast |

The three nodes should be on the same network when keepalived manages the virtual
IP. On a virtual network that blocks unknown addresses (NSX-T…), allow the virtual
IP on each node: see
[Virtual IP](install-cluster.md#virtual-ip-keepalived).

## Ports to keep closed

Ports **2379, 2380, 5432, 8008 and 3000** of a node are for the nodes only: etcd
has no password, and whoever reaches it can take over the database. They
are open on the address of the node, **in standalone mode too**, and `ufw` does
not protect them: Docker goes around it. On each node:

```bash
sudo sh ops/install.sh firewall
```

They then only accept the nodes, the virtual IP and the addresses of
`FIREWALL_ALLOW` (see
[Firewall for the cluster ports](install-cluster.md#firewall-for-the-cluster-ports)).
Ports 80 and 443 are not affected. A firewall of your network in front of the node
does the job as well.

## From the users' browsers

The portal is a page of links: opening an application is a connection **from the
user's computer** to that application, never through the portal. The browsers
must therefore reach:

- the portal (443);
- the identity provider: the sign-in page is its own;
- each application they are given.

The interface itself loads nothing from the Internet (fonts included), except the
logos you set as an outside address instead of a file.

## Check from a node

DNS and HTTPS towards what the installation needs (`OK` as soon as the server
answers, whatever it says):

```bash
for url in https://crispyportal.com https://github.com https://release-assets.githubusercontent.com \
  https://registry-1.docker.io https://auth.docker.io https://production.cloudfront.docker.com \
  https://quay.io https://cdn01.quay.io https://registry.npmjs.org https://dl-cdn.alpinelinux.org \
  https://pypi.org https://files.pythonhosted.org http://deb.debian.org http://apt.postgresql.org; do
  curl -s -o /dev/null --max-time 8 "$url" && echo "OK       $url" || echo "BLOCKED  $url"
done
```

Your identity provider (OIDC), with the address typed in the **Authentication**
screen:

```bash
curl -sS --max-time 8 https://<issuer>/.well-known/openid-configuration | head -c 200
```

Between the nodes: `sudo sh ops/install.sh check` only pings the other nodes. The
ports are checked once the nodes are started, by `sudo sh ops/install.sh status`,
which says which node and which service do not answer.
