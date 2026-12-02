# Crispy Portal

<img width="1376" height="768" alt="Crispy-portal-HD" src="https://github.com/user-attachments/assets/9e96bfde-0acc-4083-a969-e2693c5b0d8e" />

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![CI](https://github.com/blade-creator/crispy-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/blade-creator/crispy-portal/actions)

A self-hosted application portal with SSO authentication (OIDC/SAML), tile management, and a PostgreSQL HA backend via Patroni. Designed for internal platform teams who need a central app launcher secured by their existing identity provider.

---

## Features

- **SSO authentication** — OIDC (Keycloak, Authentik, Entra ID…) and SAML 2.0
- **Local administrator accounts** — emergency access without SSO, mandatory two-step verification (TOTP), recovery codes, brute-force protection
- **Tile management** — add, reorder, categorise shortcuts with logos and group-based access control; bulk actions and CSV import; per-user favorites
- **Bilingual UI** — English/French language switcher (EN by default)
- **High availability** — 3-node Patroni/etcd cluster + keepalived VIP (optional), with a firewall for the cluster ports
- **HTTPS** — certificate (PEM or PFX) uploaded in the web interface and applied to every node without restart, optional redirect and HSTS; or an external reverse proxy
- **Ops tooling** — `ops/doctor.sh`, `ops/backup.sh`, `ops/restore.sh`, `ops/admin.sh`, `ops/scan.sh` (Trivy + npm audit), `ops/update.sh` with automatic rollback
- **Audit log** — every login, tile access, and admin action is recorded; optional Syslog forwarding
- **Config backup/restore** — encrypted JSON export/import (AES-256 via `APP_SECRET_KEY`)

---

## Quick start (standalone, single node)

### Prerequisites

- Docker Engine + Docker Compose v2
- `curl` and `iproute2` on the host (used by `ops/install.sh`)

### 1. Configure

```bash
sh ops/install.sh init    # asks a few questions, generates secrets, writes .env
```

### 2. Start

```bash
sh ops/install.sh start   # checks the node, starts the stack and follows progress
```

For a 3-node cluster, answer `3`, copy the generated `cluster.env` to the other
nodes and run `sh ops/install.sh join cluster.env` there. Nodes can be started in
any order. See [DEPLOYMENT.md](DEPLOYMENT.md).

### 3. Access

Open `http://<NODE_IP>` (or `https://`, self-signed at first) in your browser.

On first access, if no SSO is configured, use the emergency local login:
`http://<NODE_IP>/debug-admin`

The first sign-in uses `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` from
`.env`, then asks for a new password and sets up two-step verification
(authenticator app).

---

## Versions

`MAJOR.MINOR.PATCH`: small change → patch (1.0.1), medium change → minor (1.1.0),
major change → major (2.0.0). History and upgrade notes: [CHANGELOG.md](CHANGELOG.md).

---

## Documentation

| Guide | Description |
|-------|-------------|
| [DEPLOYMENT.md](DEPLOYMENT.md) | Full install guide: standalone + 3-node HA, `.env` reference, TLS, NSX-T |
| [OPERATIONS.md](OPERATIONS.md) | Day-to-day operations: backups, CVE scanning, updates, troubleshooting |
| [ADMINISTRATION.md](ADMINISTRATION.md) | Web UI guide: SSO config, tiles, appearance, audit |

---

## Project structure

```
.
├── backend/          Node.js / Express API
├── frontend/         React 18 / Vite / Tailwind CSS v4
├── ha/               Patroni, HAProxy, keepalived config templates
├── ops/              Shell scripts (backup, restore, scan, update, doctor…)
├── docker-compose.yml
├── Dockerfile
└── .env.example
```

---

Website: [crispyportal.com](https://crispyportal.com)

---

##SCREENSHOTS

<img width="1863" height="949" alt="image" src="https://github.com/user-attachments/assets/0291f0b7-46ed-4d7c-81cd-23b4d42df4c2" />
<img width="1857" height="945" alt="image" src="https://github.com/user-attachments/assets/31a1b16f-45cb-4462-a4b7-0cb911eb36a2" />
<img width="1859" height="947" alt="image" src="https://github.com/user-attachments/assets/89c4aad6-5474-4220-a7e9-99ceab4a65b0" />



## Licence

Crispy Portal (this repository) is free to use and licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0).

This means:
- You can use, modify, and self-host the software freely.
- If you deploy a **modified** version as a network service, you must publish the modified source code under the same licence.
- Competitors cannot fork this code and distribute it as a closed-source SaaS without complying with AGPL.

### Commercial / Enterprise licence

If you need to integrate Crispy Portal into a proprietary product, embed it in a SaaS offering, or use it without the AGPL source-publication obligations, a **commercial licence** is available.

Contact: [contact@crispyportal.com](mailto:contact@crispyportal.com)

### Contributor Licence Agreement (CLA)

By submitting a pull request you agree that your contribution is made under the same licence terms and that the copyright holder retains the right to distribute the work under any licence (including a commercial one). See [CONTRIBUTING.md](CONTRIBUTING.md) for details.
