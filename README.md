# Crispy Portal

<img width="1376" height="768" alt="Crispy Portal" src="https://github.com/user-attachments/assets/9e96bfde-0acc-4083-a969-e2693c5b0d8e" />

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![CI](https://github.com/blade-creator/crispy-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/blade-creator/crispy-portal/actions)
[![Quality gate](https://sonarcloud.io/api/project_badges/quality_gate?project=blade-creator_crispy-portal&token=75a726ddb68d53e7e9b5c37be1f676f31adf34ad)](https://sonarcloud.io/summary/new_code?id=blade-creator_crispy-portal)
[![Security](https://sonarcloud.io/api/project_badges/measure?project=blade-creator_crispy-portal&metric=security_rating&token=75a726ddb68d53e7e9b5c37be1f676f31adf34ad)](https://sonarcloud.io/summary/new_code?id=blade-creator_crispy-portal)
[![Reliability](https://sonarcloud.io/api/project_badges/measure?project=blade-creator_crispy-portal&metric=reliability_rating&token=75a726ddb68d53e7e9b5c37be1f676f31adf34ad)](https://sonarcloud.io/summary/new_code?id=blade-creator_crispy-portal)
[![Maintainability](https://sonarcloud.io/api/project_badges/measure?project=blade-creator_crispy-portal&metric=sqale_rating&token=75a726ddb68d53e7e9b5c37be1f676f31adf34ad)](https://sonarcloud.io/summary/new_code?id=blade-creator_crispy-portal)

**One sign-in, all your applications.** Crispy Portal is a self-hosted
application portal: your users sign in once with your identity provider (OIDC or
SAML) and find, on a single page, the tiles of the internal tools they are
allowed to use. It runs on one server, or on three for high availability, and
its tiles can be managed from your scripts through a [REST API](docs/api.md).

▶️ **[Watch the video tutorial, part 1](https://youtu.be/8RZ4KDa4TRk)**: a tour of
the portal, then its installation on a new Debian server, up to the first
sign-in.

---

## Why Crispy Portal

Internal teams end up with dozens of web tools — monitoring, hypervisors, Git,
wiki, ticketing — spread across bookmarks and wiki pages. Crispy Portal gives
them one address, behind the identity provider you already run (Keycloak, Entra
ID, Authentik…): each user only sees the tiles of their groups, administrators
manage everything from the browser, and every access is recorded.

It is built for infrastructure teams: plain Docker Compose, no external service,
a PostgreSQL cluster that survives the loss of a server, and shell scripts for
the day-to-day operations (diagnosis, backup, update, vulnerability scan).

---

## Features

**For users**
- One page with the tiles they are allowed to use, search, category filters and
  personal favorites
- English and French interface

**Authentication**
- **OIDC** (with discovery) and **SAML 2.0**: import of the identity provider's
  metadata (address or file), the portal's own SAML metadata, values to declare
  on the IdP shown with copy buttons
- Admin rights given by SSO groups; administrators signed out when they are away
- **Local administrator accounts** for when SSO is down: mandatory two-step
  verification (TOTP), recovery codes, brute-force protection

**Administration in the browser**
- Tiles: logos, categories, visibility by group, end date, bulk actions, CSV import
- **File tiles**: an RDP connection or a guide in PDF to download, only for the
  groups you choose; encrypted in the database, every download recorded
- Appearance: name, logo, brand colours, page background, welcome banner, sign-in
  page with your own picture — with a live preview; colours are adjusted to stay readable
- **HTTPS**: upload a certificate (PEM or PFX), prepare a request (CSR) for the
  internal authority of your company, or get a certificate automatically from
  Let's Encrypt or another ACME authority, proven by a DNS record that you
  create (no access to your DNS) or that the portal creates through your domain
  host (OVHcloud, Cloudflare, Gandi, IONOS), no port to open; applied to every node without
  restart; HTTP → HTTPS redirect and HSTS; works on another port than 443 or
  behind a reverse proxy
- Audit log of sign-ins, tile accesses and admin actions, with Syslog forwarding
  and an adjustable retention (1 year by default)
- Encrypted configuration export and import
- **REST API** to manage tiles and categories from scripts and tools (Ansible,
  Terraform, CI): off by default, tokens with read or write rights, an expiry
  date and an optional list of allowed addresses, every change in the audit log —
  see the [API guide](docs/api.md) and its [OpenAPI description](docs/openapi.yaml)
- **System** screen: cluster state, versions, last backup, vulnerabilities found,
  size of the database and of the logs, and where the container logs are

**Operations**
- **High availability** on 3 nodes: Patroni + etcd for PostgreSQL, HAProxy, a
  virtual IP with keepalived (or your load balancer), firewall for the cluster ports
- Guided installation (`ops/install.sh`), full diagnosis (`ops/doctor.sh`),
  backups and restore tests, CVE scan (Trivy + npm audit), update with automatic
  rollback — see the [script reference](docs/scripts.md)

---

## Screenshots

**Home page of a user** — the tiles they are allowed to use, favorites and category filters.

<img width="1863" height="949" alt="Home page with the application tiles" src="https://github.com/user-attachments/assets/0291f0b7-46ed-4d7c-81cd-23b4d42df4c2" />

**System screen** — cluster state, versions, backups and vulnerabilities.

<img width="1857" height="945" alt="System screen of the administration" src="https://github.com/user-attachments/assets/31a1b16f-45cb-4462-a4b7-0cb911eb36a2" />

**Appearance screen** — name, logo, brand colours and banner, with a live preview.

<img width="1859" height="947" alt="Appearance screen of the administration" src="https://github.com/user-attachments/assets/89c4aad6-5474-4220-a7e9-99ceab4a65b0" />

---

## Architecture

The same `docker-compose.yml` runs on every server; the `.env` file decides
between one node and three. Each node runs four containers:

```mermaid
flowchart LR
    U([Users]) --> VIP["Virtual IP<br/>(keepalived or load balancer)"]
    IdP(["Identity provider<br/>OIDC / SAML"]) -.- U
    VIP --> H
    subgraph nodes["Each of the 3 nodes"]
        H["HAProxy<br/>:80 / :443"] --> A["app<br/>Node.js + React"]
        A --> H
        H --> P[("Patroni<br/>PostgreSQL 16")]
        P --- E["etcd"]
    end
```

- HAProxy is the only entry point: it balances the web traffic across the
  application of the 3 nodes and sends the database connections to the current
  PostgreSQL primary.
- Patroni replicates PostgreSQL and elects a new primary through etcd when a node
  is lost (quorum 2 out of 3).
- In standalone mode the same containers run on one server, so moving to three
  nodes changes nothing in the application.

Details: [How it works](docs/README.md#how-it-works).

---

## Quick start

**Prerequisites:** a Linux server (2 vCPU, 2 GB of memory, see
[System requirements](docs/requirements.md)) with `curl`. Docker is installed for
you if it is missing (after your confirmation).

```bash
curl -fsSL https://crispyportal.com/install.sh | sudo sh
```

The script downloads the latest release, checks its sha256 fingerprint, installs
it in `/opt/crispy-portal/crispy` (`--dir` to change it), then asks a few
questions: one server, or a cluster of three. **The same command updates** an
existing installation, one node at a time in a cluster.

Prefer to read it first? Download it, read it, then run it:

```bash
curl -fsSLO https://crispyportal.com/install.sh
less install.sh
sudo sh install.sh
```

Then open `http://<NODE_IP>` (or `https://`, self-signed at first). Sign in the
first time at `http://<NODE_IP>/debug-admin` with `ADMIN_BOOTSTRAP_EMAIL` /
`ADMIN_BOOTSTRAP_PASSWORD` from `.env`: you will choose a new password and set up
two-step verification, then configure SSO.

For three nodes, run the command on the first node and answer `3`, copy the
generated `cluster.env` to the other two and run the command there, choosing
"node 2 or 3": see [Cluster installation](docs/install-cluster.md). Every
command is run with `sudo`: see
[why](docs/README.md#commands-are-run-with-sudo). Without the
script, the archive can still be installed by hand: see
[Standalone installation](docs/install-standalone.md).

---

## Documentation

| Guide | What you will find |
|-------|--------------------|
| [Documentation index](docs/README.md) | How it works, and where to look |
| [System requirements](docs/requirements.md) | Processor, memory, disk, per server |
| [Network flows](docs/network.md) | Ports and addresses to open: users, identity provider, updates, between the nodes |
| [Standalone installation](docs/install-standalone.md) | One server, `.env` reference, first login |
| [Cluster installation](docs/install-cluster.md) | Three servers, virtual IP, firewall, failover test |
| [HTTPS](docs/https.md) | Your certificate, automatic certificate (ACME), another port, reverse proxy |
| [Administration](docs/administration.md) | The web interface: SSO, tiles, appearance, local accounts… |
| [Public API](docs/api.md) | Manage tiles and categories from scripts: tokens, requests, examples ([OpenAPI](docs/openapi.yaml)) |
| [Updating](docs/updating.md) | New versions, cluster update step by step, CVEs |
| [Backup and restore](docs/backup-restore.md) | Backups, restore tests, restore |
| [Troubleshooting](docs/troubleshooting.md) | Diagnosis, symptoms and fixes, cluster runbook |
| [Script reference](docs/scripts.md) | Every `ops/` script and its options |

---

## Tested with

What has actually been validated — the rest should work but has not been tested
yet:

| Area | Validated |
|---|---|
| Identity provider | Keycloak, with OIDC and with SAML |
| Deployment | Standalone, and a 3-node cluster with keepalived |
| Updates | Rolling update of a 3-node cluster, one node at a time |
| HTTPS | Uploaded certificate, HTTPS on a port other than 443 (port forwarding to the virtual IP) |
| Automatic certificate | Let's Encrypt on a 3-node cluster: TXT record created by hand, then records created and removed by the portal through IONOS; certificate installed on every node, renewal |
| Vulnerability scan | `ops/scan.sh` on a cluster node, on a node that does not hold the virtual IP |
| Server size | Nodes with 1 vCPU and 2 GB: the portal runs, but a scan on the node holding the virtual IP made it move (hence the [2 vCPU minimum](docs/requirements.md)) |

Feedback on Entra ID, Authentik, Okta or ADFS, on a certificate signed by Windows
AD CS or EJBCA, and on the automatic certificate with OVHcloud, Cloudflare or
Gandi, is welcome: open an issue.

### Checked on every change

[![Security checks](https://img.shields.io/github/actions/workflow/status/blade-creator/crispy-portal/ci.yml?branch=main&label=security%20checks&logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0id2hpdGUiIGQ9Ik0xMiAxIDMgNXY2YzAgNS42IDMuOCAxMC43IDkgMTIgNS4yLTEuMyA5LTYuNCA5LTEyVjVsLTktNHptLTEuMiAxNS42LTQuMS00LjEgMS40LTEuNCAyLjcgMi43IDUuOS01LjkgMS40IDEuNC03LjMgNy4zeiIvPjwvc3ZnPg==)](https://github.com/blade-creator/crispy-portal/actions/workflows/ci.yml?query=branch%3Amain)

Each pull request goes through these checks, and is merged only when they pass:

| Check | What it covers |
|---|---|
| Unit tests | Backend logic, with imitations of the database and of the DNS host APIs |
| Real stack tests | A fresh installation started in the CI: health, local administrator sign-in and OTP, HTTPS, a certificate request (CSR) and an automatic certificate from a test authority, the public API and its tokens, file tiles, the end of administrators' sessions, backup and restore, `doctor.sh`, log limits, secrets kept out of the containers that do not need them |
| Code analysis | CodeQL and SonarQube Cloud (JavaScript, workflows); Aikido when its free quota allows |
| Scripts and images | ShellCheck on every shell script, Hadolint on the Dockerfiles |
| Dependencies and images | `npm audit`, Trivy on the built images (no fixable CRITICAL vulnerability) |
| Secrets | gitleaks on the whole history |

OpenSSF Scorecard rates the practices of the repository every week. Details:
[CONTRIBUTING.md](CONTRIBUTING.md#tests).

---

## Roadmap

Ideas being considered, without dates:

- SAML: signed authentication requests
- Automatic certificate: one permanent DNS record (`dns-persist-01`) once
  Let's Encrypt offers it

---

## Versions

`MAJOR.MINOR.PATCH`: small change → patch (1.0.1), new feature → minor (1.1.0),
major change → major (2.0.0). History and upgrade notes: [CHANGELOG.md](CHANGELOG.md).

---

## Project structure

```
.
├── backend/          Node.js / Express API
├── frontend/         React 18 / Vite / Tailwind CSS v4
├── docs/             Documentation
├── ha/               Patroni, HAProxy, keepalived config templates
├── ops/              Shell scripts (install, doctor, backup, restore, scan, update…)
├── install.sh        Install or update with one command
├── docker-compose.yml
├── Dockerfile
└── .env.example
```

Website: [crispyportal.com](https://crispyportal.com) · Contributing:
[CONTRIBUTING.md](CONTRIBUTING.md) · Reporting a vulnerability: [SECURITY.md](SECURITY.md)

---

## Licence

Copyright (C) 2026 blade-creator.

Crispy Portal (this repository) is free to use and licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0): the full text is in [LICENSE](LICENSE).

This means:
- You can use, modify, and self-host the software freely.
- If you deploy a **modified** version as a network service, you must publish the modified source code under the same licence.
- Competitors cannot fork this code and distribute it as a closed-source SaaS without complying with AGPL.

### Contributor Licence Agreement (CLA)

Contributors sign the [Contributor Licence Agreement](CLA.md) on their first pull request (one click, through CLA Assistant): they keep the copyright of their work and allow it to be distributed under the AGPL-3.0 and under other licences, including a commercial one. See [CONTRIBUTING.md](CONTRIBUTING.md).
