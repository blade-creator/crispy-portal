# Changelog

Version numbers follow `MAJOR.MINOR.PATCH`:

| Change | Part raised | Example |
|---|---|---|
| Small: fix, wording, minor adjustment | patch | 1.0.0 → 1.0.1 |
| Medium: new feature, notable change | minor | 1.0.1 → 1.1.0 |
| Major: redesign, incompatible change | major | 1.1.0 → 2.0.0 |

The version shown by the application comes from `backend/package.json`
(`frontend/package.json` carries the same number). Each release is delivered as
`crispy-portal-<version>.tar.gz`.

## 1.17.0 — 2026-12-31

**Certificates from an internal authority, a picture on the sign-in page, and
administrators signed out when they are away.** Usual update; the database gets
one new table and three new columns.

### Added
- **Certificate request (CSR)** for companies with their own certification
  authority (Windows AD CS, EJBCA…), **HTTPS / Certificate** screen. The portal
  makes the key and the request, you have it signed, then upload the answer
  (`.cer`, `.crt`, `.pem` or `.p7b`).
  - The private key is stored encrypted and never leaves the portal.
  - Internal names (`portal.company.local`, `portal`) and IP addresses are
    accepted. Organisation, city, country and type of key (RSA 2048, RSA 4096,
    ECDSA P-256) are optional.
  - The current certificate stays in place until the answer is uploaded.
  - The portal tells you when the authority left out some of the names.
- **Prepare the renewal**: a new request with the same names and organisation as
  the certificate in use, in one click.
- **Reminders before a certificate expires**, when nothing renews it
  automatically: banner in the administration, audit log and Syslog 30, 14, 7, 3
  and 1 day(s) before.
- **Picture of the sign-in page** (**Appearance** screen), with a preview before
  saving. It fills the right half of the page; the title on it can be hidden.

### Security
- **Administrators are signed out after 30 minutes without activity**, and 4 hours
  after the sign-in in all cases. Until now an administrator who came back within
  8 hours stayed signed in without end. The first limit is set in the
  **Authentication** screen (5 to 240 minutes); a message warns before the end.
  Local and SSO administrators; plain users keep 8 hours without activity.

### Documentation
- New page [Network flows](docs/network.md): every port and address to open, for
  the users, the identity provider, the updates and between the nodes. Two were
  missing: port 80 to the Debian and PostgreSQL repositories, and the current
  storage of Docker Hub.
- Whole documentation read again against the code. Corrected: without **Require
  SAML assertion signing**, the documentation and the screen said that signatures
  were no longer checked. They are: a signature on the whole response is accepted
  instead, and an unsigned response is always refused. Added: `python3` is needed
  by `ops/scan.sh`.

### Changed
- The certificates of an uploaded chain are put in the order browsers expect.
- Page background: a photo taken with a phone is no longer shown on its side.

### Fixed
- `ops/doctor.sh` no longer needs `python3`: without it, running containers were
  reported as not started. `ops/scan.sh`, which does need it, says so at once.
- Audit log: the detail of a configuration import (number of tiles, categories
  and images) was empty.

## 1.16.0 — 2026-12-30

**File tiles.** Usual update; the database gets two new tables. Asked in
[#45](https://github.com/blade-creator/crispy-portal/issues/45).

### Added
- **A tile can give a file to download**: an RDP, Citrix or VNC connection, a
  guide in PDF… It uses the same groups, categories, search and favorites as the
  other tiles. 100 MB at most per file.
  - The rights are checked at every download: a copied address is useless to
    someone outside the groups. The files are encrypted in the database, never
    opened inside the portal's pages, and each download is in the audit log.
  - Administrators choose the accepted extensions (bottom of the **Tiles**
    screen). Programs, scripts and web pages are always refused.
  - The portal warns the administrator when a connection file contains a saved
    password, and when a large file weighs on the backups.
- **End date of a tile**, for a temporary access: after that day, users no
  longer see the tile nor get its file. Works for links too.
- API: `kind`, `file` and `expires_at` on applications. `expires_at` can be
  written; the file itself is uploaded in the interface.

### Good to know
- The configuration export does not contain the files; the database backup
  (`ops/backup.sh`) does.
- Going back to an older version: it does not know the end dates (the tiles
  concerned are visible again) nor the files (their tiles open nothing).

## 1.15.4 — 2026-12-23

**Two hardenings found by the security checks.** Usual update, no database change.

### Changed
- **A configuration error at startup never shows a value of `.env`.** The message
  names the variable and says what is wrong with it. The address of the portal
  and the administrator's e-mail were still printed in the container logs when
  they were invalid.
- When Docker is missing, the installer follows the method of Docker's
  documentation: the script is downloaded completely, then run. A connection
  that drops no longer runs half of it.

## 1.15.3 — 2026-12-22

**Processor check.** Usual update, no database change.

### Added
- **The processor is checked before anything is installed or updated.** The
  application needs the x86-64-v2 level. Processors have had it since about
  2009-2011, but a virtual machine can show an older one (`kvm64` type,
  compatibility mode): the images were built, then the application stopped at
  each start. The installer, `ops/update.sh` and `ops/install.sh check` now stop
  first and say what to change; `ops/doctor.sh` reports it too.
- Documentation: [Processor](docs/requirements.md#processor), with the setting
  to change for each hypervisor.

### Fixed
- When the application stops at each start, the installer shows enough of its
  messages to include the cause.

## 1.15.2 — 2026-12-22

**Installer comfort.** Usual update, no database change.

### Fixed
- **Backspace erases on the screen too**, in every question of the installer.
  1.15.1 already recorded the right answer, but some terminals still showed
  `^H` or the erased character. The arrow keys now work as well.

## 1.15.1 — 2026-12-22

**Installer fixes.** Usual update, no database change. An installation that
already works is not concerned by the first fix.

### Fixed
- **A correction typed with Backspace could break the installation**: with some
  terminals the key was stored in the answer instead of erasing. The address
  looked right on the screen, but the application refused it and never started.
  Backspace now erases in every question of the installer, and an answer holding other invisible
  characters (arrow keys) is asked again.
- `ops/check-env.sh` checks `APP_BASE_URL` and refuses invisible characters in
  any value: the mistake is reported before the images are built, not after.
- The configuration error of the application shows invisible characters
  (`\b`) instead of printing an address that looks valid.

### Changed
- When the application stops at each start, the installer says so at once and
  shows its last messages, instead of waiting up to 15 minutes without a reason.
- The installer says that building the images takes time, shows that the Docker
  installation is still running (every 15 seconds), and shows how long it has
  been waiting for the nodes.
- Documentation: [installation time](docs/requirements.md#installation-time).

## 1.15.0 — 2026-12-16

**REST API** for the tiles and categories, asked for in the first feature
request. **Usual update**: a database migration adds the table of the API
tokens; the API stays off until an administrator switches it on.

### Added
- **Public API** (`/api/v1`): scripts and external tools (Ansible, Terraform,
  CI…) create, read, change and delete tiles (with their groups and logo) and
  categories. Guide with examples: [docs/api.md](docs/api.md); reference for
  Postman, Swagger UI or client generators: [docs/openapi.yaml](docs/openapi.yaml).
- **API** screen in the administration: switch the API on or off, create
  tokens (name, **read only** or **read and write**, 30 days, 90 days or 1 year,
  optional list of allowed addresses or networks), see when and from where each
  token was last used, delete a token. Tokens expiring within 14 days are
  pointed out.
- Security of the API: off by default (404 everywhere), token shown once and
  stored as a SHA-256 fingerprint only, the session cookie never opens the API,
  unknown fields refused, 120 requests per minute per token, every change in
  the audit log (and Syslog) under the token's name. Tokens and the switch are
  not part of the configuration export.
- `TRUSTED_PROXIES` in `.env`, behind a reverse proxy: its addresses, so that
  the portal sees the visitors' real addresses (see
  [HTTPS](docs/https.md#behind-a-reverse-proxy-nginx-traefik-f5)).

### Security
- **A client could choose the address the portal saw** by sending its own
  `X-Forwarded-For` header: the portal looked one step too far back in that
  header. The per-address sign-in limits could be dodged that way (the global
  limit on failed sign-ins still applied). The portal now believes the header
  only when the request comes from an HAProxy of the installation, and only the
  entry HAProxy added; a request sent straight to port 3000 keeps its own
  address.

### Fixed
- CHANGELOG: the heading of 1.13.0 was missing (its notes appeared under
  1.13.1).

### Dependencies
- Patroni image: idna 3.22, py-consul 1.9.0. Interface fonts: Fraunces 5.3.1,
  IBM Plex Mono 5.3.2, IBM Plex Sans 5.3.1.

### To do after the update
- **Behind a reverse proxy**: until `TRUSTED_PROXIES` is set, the portal sees
  every visitor with the proxy's address (before, a visitor could choose it).
  Set it as explained in [HTTPS](docs/https.md#behind-a-reverse-proxy-nginx-traefik-f5).

## 1.14.5 — 2026-12-09

No database change. Fixes from the first CodeQL and Scorecard reports.

### Security
- **SAML metadata read from an address**: the request now goes to the address
  that was checked, not to the name again, so a second DNS answer (DNS
  rebinding) cannot send it to a forbidden address (the container itself,
  cloud metadata). The answer is cut at 1 MB while it is read; redirects are
  still refused.
- **Start-up check of `.env`**: an invalid `DATABASE_URL` is reported without
  printing its beginning, which could hold the database password.
- Decryption of stored secrets and OIDC discovery refuse a value that is not
  text, instead of failing with an internal error.
- Logo preview of an application: only an image address (http, https, a path
  of the portal or the file just chosen) is shown while it is typed.
- Release workflow: write permission given to the job only.

### Interface
- **Security** screen, "No fix available yet" box: says that the fixes are up
  to the vendors (Debian, Python, HAProxy…) and will come with a future Crispy
  Portal update, with nothing to install on your side; keeps the advice to
  assess the exposure.
- The commands shown in the interface follow the documentation:
  `sudo sh ops/…`, and the one-line command to update.

### Scripts and CI
- The 60 ShellCheck remarks of the first report are fixed or justified next
  to the line: messages printed with `printf '%b'` instead of a variable
  format, `if … then … else` instead of `A && B || C` where B could change the
  outcome, `cd … || exit`, a shell named in the two shared libraries. No
  change in what the scripts do.
- ShellCheck and Hadolint are now **blocking** in the CI. Hadolint's remarks
  are justified in the Dockerfiles: the Alpine and Debian packages stay
  unpinned so that each build takes their latest security fixes, and the
  named accounts are those of the official images.
- README: a short **Checked on every change** section lists the tests and
  analyses that every pull request goes through, with a **security checks**
  badge that follows the result of the CI on `main`.
- OpenSSF Scorecard no longer runs on pull requests (several of its checks
  only exist for `main`).

### Tests
- `backend/test/net-guard.test.js`: forbidden destinations, other schemes,
  redirects and the size limit of the metadata request.

## 1.14.4 — 2026-12-09

No database change.

### Added
- `install.sh` checks the free space of Docker before changing anything: the
  size of the current images plus 500 MB (3 GB on a new installation). When
  it is short, it stops and gives the commands that free space, instead of
  failing half-way through the build.
- `doctor.sh`: when several machines answer for the virtual IP, it names each
  one (this node, another node, or a device that is not a node), to tell two
  keepalived holders from a network answering in a node's place.

### CI (GitHub only, nothing changes on the servers)
- ShellCheck (shell scripts) and Hadolint (Dockerfiles), in a new **Lint**
  job, and OpenSSF Scorecard (practices of the repository, results in the
  Security tab). **Report only** for now: their remarks show on the pull
  request without failing it; they become blocking once the first report is
  fixed or justified.
- The workflows only get the permissions they use, and their actions are
  pinned to a commit (`actions/checkout` 5.1.0, `actions/setup-node` 5.0.0,
  which run on Node 24 instead of the deprecated Node 20).

### Documentation
- `troubleshooting.md`, **Several machines answer for the VIP**: what each
  answer means and what to do.
- `troubleshooting.md`, **No disk space left**: the error messages of a full
  disk, which file system to look at, the commands that free space safely and
  the ones never to run.
- `updating.md` and `requirements.md`: the free space an update needs.

## 1.14.3 — 2026-12-09

No database change.

### Fixed
- `sudo sh ops/install.sh status` now names the database leader
  (`leader: crispy-node02`, or `leader: none`) instead of `leader: yes`, which
  could be read as "this node is the leader".

### Documentation
- `updating.md`: shorter "Moving the installation to a safe folder" (only
  installations made before 1.14.2 in a home folder need it).

### Dependencies
- `@xmldom/xmldom` 0.8 → 0.9 (reads the SAML metadata). The new version no
  longer accepts the way the portal handled XML errors, which would have
  broken every metadata import: the parser is adapted, and new tests cover a
  valid descriptor and each refusal.
- Patroni image: `idna` 3.21 and `wcwidth` 0.9.6 (small fixes).

## 1.14.2 — 2026-12-08

No database change. **Installation in a home folder**: read
**Before the update** below first.

### Fixed
- `ops/doctor.sh` never showed the size of the database volume: the line is
  back in the **Disk space** section. The continuous integration now runs
  `doctor.sh`.
- Importing the configuration of another installation also copied its date of
  last backup and its last vulnerability scan: the **System** screen showed
  them until the next backup and scan. The export no longer carries them, and
  an import ignores them in older files.
- **Security: the scripts run as root, but other accounts could change
  them.** An installation in a folder of an ordinary account (a home folder,
  for an archive extracted by hand) let that account get root access through
  the nightly backup or the update, and the release archive gave write access
  to the group. Now:
  - `install.sh` gives the folder to root at each installation and update,
    with write access for root only, makes the files that hold secrets
    (`.env` and its copies, `cluster.env`, the backups) readable by root only,
    and refuses to install or update, before changing anything, in a folder
    whose parents another account can change;
  - `ops/install-cron.sh` refuses to schedule the backup in such a folder,
    and creates `backups/` and its log readable by root only;
  - `install.sh` and `ops/install-cron.sh` refuse a folder that holds a
    symbolic link (the release has none), before changing any permission:
    root must not follow a link to a system file;
  - `ops/doctor.sh` checks it all (new **Permissions** section: owner of the
    files, parent folders, symbolic links, files with secrets, a
    `cluster.env` left behind);
  - the release archive no longer gives write access to the group.
- `ops/install.sh init` showed a `scp cluster.env` command that an ordinary
  account cannot run (the file is readable by root only). It now shows a copy
  that works, readable by your account only, and how to delete every copy.

### Documentation
- **One rule for every command: `sudo`** (`sudo sh ops/<script>.sh`,
  `sudo docker …`, `curl … | sudo sh`). The documentation used three forms,
  and the commands without `sudo` failed on an installation made with
  `install.sh`, which belongs to root. Why, and what keeps it safe:
  [Commands are run with sudo](docs/README.md#commands-are-run-with-sudo). The
  messages of the scripts follow the same rule.
- Reviewed against the code. New: the optional `.env` variables
  (`SESSION_MAX_AGE_HOURS`, node names) and those not to change; the addresses
  the builds download from; a portal name behind a DNS host proxy (Cloudflare);
  moving the domain to another host with the automatic certificate.
- Troubleshooting: emptying the build cache when the disk is full; the volume
  removals are limited to the cases where they are safe.
- Corrected: what the configuration export carries (also Syslog, audit
  retention, lock policy of the local accounts), the audit events listed, the
  ports published between the nodes, and a few screen labels.
- Removed: the etcd 3.5 → 3.6 upgrade, which no published version needs.

### Before the update
**Installation in a home folder** (for example `/home/<user>/crispy`, an
archive extracted by hand): `install.sh` refuses to update it. Move it first,
one node at a time, with the version already installed; the data stays in
place: [Moving the installation to a safe folder](docs/updating.md#moving-the-installation-to-a-safe-folder).
An installation made with `install.sh` (in `/opt/crispy-portal`) has nothing
to do.

### To do after the update
1. From now on, run the scripts with `sudo`: `sudo sh ops/doctor.sh`. Its
   **Permissions** section must be ✅.
2. Installation updated by hand (not with `install.sh`): run the commands that
   the **Permissions** section shows.

## 1.14.1 — 2026-12-07

**Usual update**, no database change.

### Fixed
- **Audit → Log retention** showed "Internal error" under its text, and the
  **System → Logs and storage** card had no sizes: the query that measures the
  audit log was incomplete. The duration and the automatic purge were not
  affected. The continuous integration now runs this query on a real database.

## 1.14.0 — 2026-12-07

Logs: retention of the audit log, limit of the container logs, and their size
shown in the administration. **Usual update**: a database migration adds the
retention setting.

### Added
- **Retention of the audit log**: **Audit** screen, **Log retention** card.
  Events older than the chosen duration (3 months to 5 years, or unlimited;
  **1 year by default**) are deleted automatically several times a day. The
  card shows what the log weighs (events, size, oldest, rate per day, estimate
  for the chosen duration, size of the whole database). Each purge and each
  change of the duration is recorded in the audit log. Until now the log was
  never purged: it grew in the database, on every node and in every backup.
- **Logs and storage** card on the **System** screen: size of the database and
  of the audit log, and the container logs: limit, location on the node, and
  two commands to copy that show the exact path and size of each file.
- `ops/doctor.sh` shows the path and size of each container's logs, and the
  disk usage of Docker's folder.

### Fixed
- **Container logs grew without limit** (HAProxy writes one line per
  connection, Patroni one every 10 seconds). Each container now keeps 3 files of
  10 MB at most: 120 MB at most per node.
- **The opening of a tile was no longer recorded in the audit log** (since
  1.4.0). The portal refused the request, which lacked the header that every
  change needs (protection against cross-site requests). Openings are recorded
  again (`app.access` in the audit log, and Syslog when enabled), also when the
  tile opens in the same tab. A test now checks that every change sent by the
  web interface carries this header.

### To do after the update
- At the first purge (one hour after the update), the events older than 1 year
  are deleted. To keep them: choose a longer duration, or **Unlimited**,
  in **Audit → Log retention** right after the update.
- The log limit applies to containers created by the update: nothing to do.
  `ops/doctor.sh` warns about a container that would still have no limit.

## 1.13.2 — 2026-12-06

**Usual update**, no database change.

### Fixed
- **Cluster update with `install.sh`**: the firewall of each node is applied
  again with the rules of the new version, right after the node is updated (on
  the nodes that have it, same allowed addresses). Before, the command was only
  suggested on the last node, although every node needs it.
  Running the command again on a node already up to date applies it again too
  (a refresh that failed is retried that way). `ops/install.sh firewall --yes`
  applies without asking.

### To do after the update
- **Cluster with the firewall, updated to 1.13.x before this version**: run
  `sudo sh ops/install.sh firewall` on the nodes where it was not run after
  the update (from now on, `install.sh` does it).

## 1.13.1 — 2026-12-06

Security fixes of the database image. **Usual update**, no database change.

### Fixed
- **The Patroni (database) image did not take the Debian fixes any more.** Its
  build applies them (`apt-get upgrade`), but Docker reused that step from its
  cache at each update: openssl, zstd and others stayed on the versions of the
  first build. The step now runs again at each update, like the one of the
  application image. This update applies the fixes available today (openssl
  3.5.10 among others).
- `install.sh` (cluster update) built the images without their date: the
  application image could come from the cache too.

### Not fixed yet
- **HAProxy**: the official `haproxy:3.2-alpine` image has not been rebuilt
  with the Alpine fixes (busybox, openssl) yet. A version of Crispy Portal will
  move to it once it is published.
- **Database image**: the vulnerabilities without a published fix (libxml2,
  Python 3.13, expat…) are fixed by Debian later; the next updates apply them.


## 1.13.0 — 2026-12-06

Install and update with one command. **Usual update**, no database change.

### Added
- **`install.sh`**: installs or updates Crispy Portal with one command,
  `curl -fsSL https://crispyportal.com/install.sh | sudo sh`, or in two steps to
  read it first. Published with each release (also at
  `releases/latest/download/install.sh`). It checks the prerequisites (and
  offers to install Docker), downloads the release, refuses an archive that does
  not match its sha256 fingerprint, and keeps it next to the installation.
  - **New installation** in `/opt/crispy-portal/crispy` (`--dir` to change it,
    recorded in `/etc/crispy-portal.conf`): one server, first node or node 2/3 of
    a cluster (`--join cluster.env`), then the usual assistant.
  - **Update**, same command. Standalone: restore point, then `ops/update.sh`.
    Cluster: this node only, following `docs/updating.md`. It refuses an
    incomplete cluster, and refuses the leader until both replicas run the new
    version, then offers to move the leader role. It then keeps a restore
    point, backs up, builds, restarts and waits until the node is back. An
    update that stopped half-way is resumed by the next run.
  - `--version X.Y.Z` installs a given version (latest by default); an older
    one needs `--force`. `--yes` answers the confirmations.

### Fixed
- `ops/backup.sh` read the database of the node it ran on: on a replica, the
  copy could miss the last writes. It now reads the leader through HAProxy,
  like the application.
- `ops/install.sh firewall`, run again on a node that already had the firewall,
  applied the new rules with a restart that removed the old ones first: the
  cluster ports were open for a moment. It now reloads the rules in place.

### To do after the update
- **Cluster with the firewall**: run `sudo sh ops/install.sh firewall` again on
  each node (fix above).
- An installation made before this version is found when the command runs from
  its folder (or with `--dir`); the folder is then recorded for the next times.

## 1.12.0 — 2026-12-06

Security: fixes from an outside scan of the code, and stricter defaults.
**Usual update**, no database migration by the application. Read the three
points of *To do after the update* below.

### Security
- **Only the selected SSO provider signs people in.** With OIDC selected, the
  SAML sign-in addresses are refused (and the other way round), even if the
  other provider is still configured. The portal's SAML metadata stays
  available, to prepare SAML on the identity provider before switching.
- **SSO admin rights are checked again after one hour.** The groups come from
  the identity provider at sign-in; before, someone removed from the admin group
  kept the rights for as long as they used the portal. Now, an hour after
  sign-in, opening an admin screen goes through the identity provider again
  (usually without a prompt) and the groups are read again. Plain users and
  local administrator accounts are not affected.
- **The application container no longer receives the whole `.env`**: only the
  variables it uses. The database superuser, replication and VRRP passwords stay
  out of it. HAProxy, which faces the Internet, only receives the node
  addresses.
- **The application's database account loses CREATEDB**, which it never used.
  New clusters never get it; on existing clusters, the leader removes it by
  itself when it starts (`ha/patroni-on-role.sh`).
- **SAML needs `APP_BASE_URL`**: the callback address and the portal's metadata
  were built from the address the browser sent when it was missing. SAML is now
  refused without it, and the Authentication screen says so.
- **Firewall of the cluster ports**: applying new rules no longer empties the
  live ones first (a short moment when every connection was let through). The
  new rules are built aside, put in place, then the old ones are removed.
- **Tiles hidden from a user**: they can no longer be added to that user's
  favorites, nor recorded in the audit log as opened by them.

### Changed
- `ops/update.sh` (standalone) scans **the new images**, after the build and
  before they are started: before, it scanned the version being replaced.
  Answering no at the scan leaves the running version untouched.
- `ops/doctor.sh`, in a cluster: warns when the firewall is missing, and checks
  keepalived (installed, running) and that a single node holds the virtual IP
  (with `arping`, package `iputils-arping`).
- Authentication screen: a warning when the SAML metadata address uses
  `http://`.
- Backup screen: the import says clearly that settings missing from the file
  keep their current value.
- `ops/install-cron.sh` only accepts numbers for the hour and the minute;
  `ops/check-env.sh` no longer loads `PATH` and similar keys from `.env`.

### To do after the update
1. **Administrators sign in again once**: sessions opened before the update
   have no sign-in time, so their admin rights are checked at the first admin
   screen.
2. **Cluster with the firewall**: run `sudo sh ops/install.sh firewall` again on
   each node, to install the new version of the rules script (it is a copy, the
   update does not replace it).
3. **Variables of your own in `.env`** for the application (other than those of
   `.env.example`): they no longer reach it. An outgoing proxy (`HTTP_PROXY`,
   `HTTPS_PROXY`, `NO_PROXY`, `NODE_USE_ENV_PROXY`) and `TZ` still do.

## 1.11.1 — 2026-12-03

The vulnerability table says where each fix comes from. Display and
documentation only: usual update, no database change.

### Changed
- **System screen, vulnerability details**: a **Status** column says, for each
  vulnerability, where its fix comes from: an image built by Crispy Portal
  (applied at the next update), an official image used as it is, such as HAProxy
  or etcd (Crispy Portal does not modify it and takes the fixed official image in
  a next version), a dependency of the portal, or no fix published yet. A line
  above the table asks not to update the components by hand: they are tested
  together, and fixes come with the versions of Crispy Portal.
- npm dependencies with a fix show “Fix published” instead of the
  `npm audit fix` command; `ops/scan.sh` ends with the same advice.

### Documentation
- `docs/updating.md`: “Who fixes a vulnerability?” replaces the instructions
  for updating the components by hand, which move to `CONTRIBUTING.md`
  (maintainers).
- Code comments for contributors: how a request for an automatic certificate
  goes (`lib/acme.js`), how to add a domain host (`lib/dns-providers.js`), and
  the parts of the certificate card (`AcmeForm.jsx`).

## 1.11.0 — 2026-12-03

The portal can create the DNS records of the automatic certificate itself,
through the domain host. Usual update (`ops/update.sh`, one node at a time in a
cluster); the database migration (`008_acme_dns_api.sql`) runs by itself.
Nothing changes for those who create the records by hand.

### Added
- **Records created by the portal** (optional), HTTPS tab, automatic
  certificate: OVHcloud, Cloudflare, Gandi and IONOS. The portal creates the
  TXT records, checks every minute, installs the certificate, then deletes the
  records. Creating them by hand stays the default.
  - **Test the connection**: creates then deletes a test record, which proves
    the access and the right to write.
  - The key is stored encrypted with `APP_SECRET_KEY` and never sent back to
    the browser; the documentation explains how to limit it to DNS records.
  - If the host fails: the records are shown for creation by hand, with the
    usual reminders, and the host is tried again every 6 hours, 4 attempts at
    most. Audit events `tls.acme_dns_published`, `tls.acme_dns_failed`,
    `tls.acme_dns_gave_up`, `tls.acme_dns_test`.
  - Unit tests of the four hosts against imitations of their APIs, run by the
    continuous integration. Tested for real with IONOS and Let's Encrypt on a
    3-node cluster: connection test, then renewal with the record created and
    removed by the portal, new certificate installed on every node.

### Fixed
- System screen, Application: the build date showed “Invalid Date”.
  `ops/update.sh` ran the build through `sudo`, which dropped the build date,
  version and commit; they are now passed explicitly. An image built without
  `ops/update.sh` records its own build date, and an unknown date is left empty.

- `ops/scan.sh` could make the portal unreachable: on a node with a single
  processor, Trivy took it for minutes, the portal answered too slowly and
  keepalived moved the virtual IP. Trivy now runs at the lowest priority and
  looks for vulnerabilities only (no longer for secrets in the images, the
  slowest part). On the node that holds the virtual IP, `ops/scan.sh` warns and
  asks for confirmation.
- `ops/update.sh` now refuses to run on a cluster node (it is for a standalone
  installation; the documentation already said so). The cluster procedure in
  `docs/updating.md` gains a vulnerability scan at the end (step 8), on one
  node that does not hold the virtual IP.
- `ops/scan.sh` scanned the HAProxy image twice (it is also used by the
  `etcd-perms` service) and counted its vulnerabilities twice in the totals.
- `ops/scan.sh` now deletes what Trivy extracts from the images after each scan
  (`trivy clean --scan-cache`). Its vulnerability database stays in
  `/root/.cache/trivy` (about 2 GB): it is needed for the next scan.

### Security
- HIGH vulnerabilities of busybox and openssl fixed in the application image.
  The latest official Node image (24.23.0) does not carry these Alpine fixes
  yet: the image now installs them at each build (`apk upgrade`).
- HAProxy 3.2.28 (was 3.2.27). Its official image does not carry the busybox
  and openssl fixes yet either: they will come with a later official image.

### Documentation
- New page **System requirements** (`docs/requirements.md`): processor, memory,
  disk and outgoing network access per server, measured on a test cluster. At
  least 2 vCPU: with one, the update and scan scripts can move the virtual IP.

### Changed
- `ops/doctor.sh` shows a renewal in progress with records created by the
  portal as fine, not as an action to take.

## 1.10.0 — 2026-12-02

Automatic certificate from Let's Encrypt or another ACME authority. Usual update
(`ops/update.sh`, one node at a time in a cluster); the database migration
(`007_acme.sql`) runs by itself. Nothing changes until the feature is used.

### Added
- **Automatic certificate (ACME)**, HTTPS tab: the portal gets a certificate
  from Let's Encrypt (or its test service, or any ACME authority, internal or
  public, with EAB credentials when required), installs it on every node and
  renews it when a third of its lifetime is left. The domain is proven by DNS
  TXT records that the administrator creates (`dns-01`): the portal gets no
  access to the DNS and needs no port open to the Internet.
  - One node at a time acts (database lock); the account, the request in
    progress and the records are in the database, so any node can continue.
    Account key and EAB key are encrypted with `APP_SECRET_KEY`.
  - **Check** looks for the records first (no attempt wasted at the
    authority), with **Ask the authority anyway** for an internal DNS that does
    not see the public one. Every hour, the portal also checks by itself and gets
    the certificate as soon as the records are visible.
  - Reminders: banner on every administration screen, **System** screen,
    `ops/doctor.sh`, and audit events (also sent to Syslog):
    `tls.acme_action_required`, `tls.acme_reminder` (14, 7, 3, 1 days before
    expiry), `tls.acme_expired`, `tls.acme_issued`, `tls.acme_failed`.
  - Own ACME client (RFC 8555) built on Node.js and openssl: no new dependency.
    Tested in the continuous integration against Pebble, the test authority of
    Let's Encrypt, and on a 3-node cluster with Let's Encrypt (TXT record created
    by hand, certificate installed on every node, HTTPS published on port 8443).
- `SECURITY.md`: how to report a vulnerability privately, supported versions,
  scope.
- Releases are published automatically when a version tag is pushed: archive,
  sha256 fingerprint and CHANGELOG notes on the GitHub Releases page.
- `CLA.md`: the Contributor Licence Agreement that contributors sign through
  CLA Assistant on their first pull request.
- Secret scan (gitleaks) of the whole history in the continuous integration;
  reviewed false positives are listed in `.gitleaksignore`.
- Issue forms: bug report (version, deployment, sign-in method, logs with a
  reminder to remove secrets) and idea; security problems are sent to private
  reporting.

### Changed
- **Back to the self-signed certificate** is also offered for an ACME
  certificate; uploading a certificate stops the automatic renewal.
- The copy line component is shared between the sign-in and HTTPS screens.

### Fixed
- `LICENSE` is now the official, unmodified text of the GNU AGPL v3.0 (the
  licence forbids changing it, and GitHub could not recognise the edited copy);
  the project's copyright notice moved to the README.

### Documentation
- Installation and updates start from the Releases page, with a check of the
  archive's fingerprint.
- README: the offer of a commercial licence is withdrawn; Crispy Portal is
  distributed under the AGPL-3.0 only.
- HTTPS guide: automatic certificate (before you start, first certificate,
  renewal, internal authority and EAB, problems).

## 1.9.3 — 2026-12-02

Second batch of fixes from the SonarQube analysis. Rebuild required (the
database image changes); no database migration.

### Security
- Patroni and its Python dependencies are installed at exact versions, each file
  checked against its fingerprint (`ha/patroni-requirements.txt`), pre-built
  packages only except the two published as sources alone. The versions are the
  ones already running (Patroni 3.3.11). Dependabot proposes their updates.
- `npm` no longer runs the installation scripts of dependencies, in the image
  and in the continuous integration.

## 1.9.2 — 2026-12-02

Fixes from a first SonarQube Cloud analysis. Rebuild required; no database
migration.

### Security
- The HTTP → HTTPS redirect only leads to a name the portal knows: the name of
  `APP_BASE_URL`, the virtual IP, a node address or the machine itself. Any other
  name sent by the browser is replaced by the name of `APP_BASE_URL` (no redirect
  without it). Only the path and the query of the request are kept.
- Trivy is installed from a fixed release whose fingerprint is checked, by
  `ops/scan.sh` and by the continuous integration, instead of running an
  installation script downloaded from its main branch.
- No more default database password in the code (development only).

### Fixed
- Failed reloads of the Tiles screen are no longer silent errors in the browser.
- Copy buttons of the Authentication screen no longer raise an error on a page
  served over HTTP.

### Accessibility
- Every field label of the administration screens is linked to its field.
- The Syslog switch of the Audit screen is a real switch: keyboard and screen
  readers.

### Documentation
- The guides move to a `docs/` folder, one per topic, each with a table of
  contents: [index](docs/README.md), standalone installation, cluster
  installation, HTTPS, administration, updating, backup and restore,
  troubleshooting, and the `ops/` script reference. `DEPLOYMENT.md`,
  `OPERATIONS.md` and `ADMINISTRATION.md` are replaced by these files.
- The administration guide follows the new interface (side menu, screens) and
  the Audit screen shows the last 500 actions.
- New README: why the portal, features, screenshots, architecture diagram,
  tested environments and roadmap.

## 1.9.1 — 2026-12-02

SAML fix. Rebuild required; no database migration.

### Fixed
- SAML sign-in failed with Keycloak (`InvalidNameIDPolicy`): the portal asked for
  the e-mail Name ID format. It no longer imposes a format. The e-mail is read
  from the `email` (or `mail`) attribute: add that mapper on the IdP.

## 1.9.0 — 2026-12-02

SAML configuration made easier, and a fix for tiles. Rebuild required; no
database migration.

### Added
- **SAML: import the identity provider's metadata** from its address (the
  `/descriptor` URL) or from the XML file. The entry point and the signing
  certificate(s) are filled in; nothing is saved until you save, and every field
  can still be entered by hand. The certificate field now accepts several
  certificates (key rollover).
- **SAML: the portal's own metadata** published at `/auth/saml/metadata`, to be
  imported by the identity provider instead of typing the values.
- **SAML: values to declare on the identity provider** (ACS URL, Entity ID) with
  copy buttons, as for OIDC.

### Fixed
- A tile could not be created or edited without a category (an empty category
  was read as category 0 and refused by the database).
- The emergency-access note of the Authentication screen showed its sentence
  twice and misplaced `/debug-admin`.

## 1.8.1 — 2026-12-01

The remaining administration screens get the new look. Rebuild required; no
database migration. Presentation only: no behaviour, text or translation changed.

### Changed
- The other eight administration screens (Tiles, Categories, Authentication,
  Local accounts, HTTPS / Certificate, Backup, Audit, System) now share the look
  of **Appearance**: white cards on cream, 48 px fields, amber primary button,
  secondary buttons with a navy border, status pills and banners with an icon
  and a text, technical values in IBM Plex Mono, wider tables. Presentation only:
  no behaviour, text or translation changed.
- `ops/doctor.sh` warns when `APP_BASE_URL` in `.env` differs from the value the
  running application uses (a `restart` does not re-read `.env`); the HTTPS
  documentation now says to recreate the container and to include the public
  port in `APP_BASE_URL` when it is not 443.
- The active sidebar item no longer shows a white outline after a click; the
  outline remains for keyboard navigation.

## 1.8.0 — 2026-12-01

New look of the portal and the sign-in pages, steps 1 and 2 of the redesign.
Rebuild required; no database migration. Sign-in, routes and permissions work
as before.

### Upgrade notes
- The new design applies to existing installations. A page background or accent
  colour you had chosen is kept; the former default colours are ignored.
- The tile, top bar and sign-in card colour and opacity settings no longer have
  any effect.
- The page background no longer applies to the sign-in page.

### Changed
- New theme (navy, cream, amber) with fonts served by the portal (Fraunces, IBM
  Plex Sans and Mono).
- Common layout: sidebar with the administration screens, top bar with
  breadcrumb, search and language; menu on small screens.
- Home page: welcome banner, favourites, category filters, new tiles.
- Sign-in page in two columns; sign-in steps and `/debug-admin` restyled.
- New flat logo and favicon, drawn after the official logo.
- **Appearance** screen: name, logo, logo size, structure and accent colours,
  page background, welcome banner, sign-in subtitle and button label, with a
  preview. Colours are adjusted to stay readable.

The other administration screens keep their former look, in a dark frame.


## 1.7.1 — 2026-12-01

HTTPS published on a port other than 443. Rebuild required; no database
migration.

### Added
- **Public HTTPS port** option in the HTTPS tab (443 by default), for a router or
  firewall forwarding another port to the portal.

### Fixed
- The HTTP → HTTPS redirect always led to port 443. It now uses the public HTTPS
  port, and can only be enabled from a page open on that port.

### Documentation
- Wait for a node to come back before checking it during a cluster update.
- HTTPS on another port, and the browser HSTS error.

## 1.7.0 — 2026-12-01

HTTPS managed from the web interface. Rebuild required; the database receives
migration 006.

### Upgrade notes
- **Port 443 must be free** on every node: HAProxy now always listens on it.
- The **native TLS mode** is removed, as well as the commented HTTPS block of
  `ha/haproxy.cfg`. A certificate installed that way must be uploaded again in
  the **HTTPS / Certificate** tab.
- `SECURE_COOKIES` is no longer needed. Remove the line from `.env`, or leave
  `false`; `true` still forces secure cookies (no sign-in over HTTP then).
- Behind a reverse proxy, it must send `X-Forwarded-Proto: https`.
- HSTS is no longer sent by default; enable it in the HTTPS tab if wanted.
- Users on HTTPS have to sign in again once.
- During a rolling update, only the updated nodes answer on port 443.

### Added
- Port 443 open at installation with a self-signed certificate.
- Upload of a certificate (PEM, or PFX/P12 with password) in the interface,
  stored in the database (key encrypted) and applied to the HAProxy of every
  node without restart.
- HTTP → HTTPS redirect (enabled from an HTTPS page only) and separate HSTS
  option; `ops/admin.sh https-redirect off` for emergencies.
- Session cookies marked secure automatically over HTTPS.

### Changed
- `ops/doctor.sh` checks the certificate presented on port 443.
- The application image includes `openssl`.

### Fixed
- `ops/doctor.sh` always reported "No backup recorded". It now shows, on every
  node, the date of the last backup, the node that holds it and the file path
  (run `ops/backup.sh` once after updating to record the node).

### Documentation
- Administration guide: user portal, tile reordering (arrows, not drag and drop),
  filters, bulk actions, CSV import, System tab, audit actions, SSO group checks,
  local account troubleshooting.
- Operations guide: current sign-in limits, `ops/install.sh firewall`.
- README, contributing guide and `.env.example` brought up to date.

## 1.6.0 — 2026-12-01

Local administrator accounts with two-step verification. Rebuild required; the
database receives migrations 004 and 005.

### Added
- **Local accounts** tab: several local administrators, each with a password
  (12 characters minimum) and a mandatory one-time code (authenticator app),
  with 10 single-use recovery codes.
- Brute-force protection of these accounts: temporary lock after repeated
  failures, adjustable (on/off, 3–10 attempts, duration), unlock button.
- `ops/admin.sh`: list, unlock, reset the verification or the password from the
  server.
- CI: end-to-end test of the local accounts on a real database.

### Security
- The `.env` account only creates the first local administrator; its password
  must be changed at first sign-in.
- SSO no longer grants administration because the email equals
  `ADMIN_BOOTSTRAP_EMAIL`: only the admin groups do.
- Resetting or deleting a local account ends its open sessions.

### Fixed
- File pickers (logo, background image, tile logo, configuration import, TLS)
  show a real button and their texts in the portal's language, instead of the
  browser's own texts.
- Login page: the button and subtitle stored in French by versions before 1.2.0
  are cleared when they were never changed; the default text then follows the
  visitor's language.
- `ops/backup.sh` refuses options (`ops/backup.sh --test …` used to fail with a
  `mkdir` error) and points to `ops/restore.sh --test`.
- `ops/restore.sh`: stopping the app on the other nodes is recommended, not
  required (their connections are closed and reopen on their own).

### Upgrade notes
- Before updating, check that the **admin groups** are set if your SSO account was
  an administrator through its email.
- At the first start, the account of `ADMIN_BOOTSTRAP_EMAIL` /
  `ADMIN_BOOTSTRAP_PASSWORD` is created: keep both in `.env` until you have signed
  in at `/debug-admin` and set up the verification. Open local sessions are closed.
- Cluster: update all nodes before using the local accounts (an older node does
  not know them).
- The nodes' clocks must be synchronised (NTP).

## 1.5.0 — 2026-11-30

Cluster hardening. Rebuild required (Patroni image); no database change.

### Security
- New `ops/install.sh firewall`: ports 2379, 2380 (etcd), 8008 (Patroni),
  5432 (PostgreSQL) and 3000 (app) only accept the nodes, the VIP and the
  addresses in the new `FIREWALL_ALLOW` setting. The rules go in Docker's
  `DOCKER-USER` chain (Docker bypasses `ufw`) and a `crispy-firewall` systemd
  service restores them at boot. Ports 80/443 stay open.
- The Patroni REST API requires a password for changes (switchover, restart,
  configuration). It is derived from `POSTGRES_SUPERUSER_PASSWORD`, or set with
  the new `PATRONI_RESTAPI_PASSWORD`. Read-only checks stay open.
- PostgreSQL accepts the superuser and replication accounts only from the nodes
  and the local Docker network (they were accepted from any address). The rules
  now apply to existing clusters at every start, not only at creation.

### Upgrade notes
- Cluster: during the rolling update, run the leader switchover (step 6) **from
  a node already updated**: an old node's `patronictl` does not know the
  password yet.
- Once the 3 nodes run 1.5.0: `sh ops/install.sh firewall` on each node.
- A monitoring server reading Patroni (8008), or a tool connecting to
  PostgreSQL from another machine, must be listed in `FIREWALL_ALLOW`. The
  `postgres` superuser can no longer connect from outside the cluster.

## 1.4.1 — 2026-11-30

Audit follow-up: small fixes. Rebuild required; no database change.

### Security
- Login page: the `?next=` parameter only accepts pages of the portal (a crafted
  link could send a user to another site right after login).
- etcd no longer runs as root: it runs as an unprivileged user with no
  capability. A one-shot `etcd-perms` service hands it the data volume, including
  volumes created by earlier versions (nothing to do by hand).
- OIDC discovery and syslog can no longer target the server itself
  (`localhost`) or cloud metadata addresses. LAN addresses stay allowed.
- Tile clicks recorded in the audit log are capped at 60 per user per 10 minutes.
- `multer` (file uploads) upgraded to the maintained 2.x line.

### Fixed
- `ops/restore.sh` works from any node of a cluster: it restores on the primary
  through HAProxy (it used to fail on a replica while reporting success). The
  restore runs in a single transaction, and the script stops if the safety
  backup fails.
- `ops/update.sh` stops in error when the smoke tests fail (it used to report
  success), and prints the rollback command.

### Added
- `ops/restore.sh --test <dump>`: checks that a backup restores, in a temporary
  database, without touching current data.

### Changed
- `/debug-admin` uses the same login form as the login page (duplicate removed).

## 1.4.0 — 2026-11-30

Security audit: fixes. Rebuild required; the database receives migration 003.

### Security
- SAML: the assertion must be addressed to this portal (audience check was off),
  and a replayed assertion is refused.
- The session ID changes at login (session fixation).
- Changes through the API require an `X-Requested-With` header that another site
  cannot add, including a sibling sub-domain (cross-site request forgery).
- Emergency local login: constant-time password check, an overall limit of
  50 attempts per 15 minutes whatever the client address, failed attempts logged.
- Rate limits no longer share their counters (each request counted only once).
- Uploaded files are served with a restrictive policy (an SVG cannot run code).
- Tile links: `javascript:`, `data:` and `vbscript:` addresses are refused, and
  ignored if already stored.
- Internal error details are logged instead of being sent to the browser.
- The public `/api/system/version` no longer lists Node.js and image versions.
- `ops/backup.sh`: backups readable by their owner only.

### Fixed
- SAML login could not succeed: the request IDs it checks were kept in memory
  by a short-lived object. They are now stored in the database, shared by all nodes.
- SAML: IdPs that sign only the assertion (Entra ID, for example) are accepted.
- OIDC logout sends the ID token to the IdP.
- Audit log: login events show their label (OIDC, SAML, local).
- A database error during CSV import no longer stops the application.

### Removed
- Unused code: former SQLite schema, an unused admin drawer component, duplicated
  upload helpers, unused settings and functions.

### Upgrade note
- During a rolling update, a browser with the previous interface open gets
  "Request refused" when saving: reload the page.

## 1.3.1 — 2026-11-30

### Removed
- `ops/upgrade.sh` and the "Upgrading with git" setup added in 1.3.0: not needed
  at this stage. Nodes are upgraded from the release archive, as before.
- No change to the application: nothing to rebuild.

## 1.3.0 — 2026-11-30

### Added
- `ops/upgrade.sh vX.Y.Z`: upgrades a node to a released version fetched with
  git, standalone or cluster (one node at a time), with checks, backup, rollback
  point and health check. One-time setup in `DEPLOYMENT.md`, "Upgrading with git".

## 1.2.1 — 2026-11-30

### Fixed
- The default site title is "Crispy Portal". Existing installations are renamed
  by a database migration, only if the former default "SSO Dashboard" was kept.
- `ops/scan.sh` results reach the web interface: `npm audit` no longer requires
  npm on the host, and the result is saved on the primary from any node.
- `ops/backup.sh` records the last backup date from any node.

## 1.2.0 — 2026-11-30

### Security
- HAProxy no longer runs as root: unprivileged user, all capabilities dropped,
  `no-new-privileges`. The unused admin socket is removed.
- Native TLS users: the certificate file must be readable by the HAProxy user
  (see `DEPLOYMENT.md`, "TLS (HTTPS)").

### Fixed
- New installations no longer get a French SSO button label and subtitle: the
  default text follows the visitor's language. Existing installations keep their
  stored text; clear the two fields in the Appearance tab to get the default.
- Appearance tab: the subtitle hint matches the actual behaviour.

## 1.1.1 — 2026-11-30

### Changed
- Documentation (`DEPLOYMENT.md`, `OPERATIONS.md`, `ADMINISTRATION.md`),
  `.env.example` and the remaining code comments are now in English.
- No change to the application behaviour: nothing to redeploy.

### Fixed
- Documentation: `docker system prune` does not remove volumes; the reference to a
  debug tab showing SSO claims is removed.

## 1.1.0 — 2026-11-30

### Security
- Frontend dependencies upgraded to remove all `npm audit` findings:
  `react-router-dom` 6 → 7, `i18next` 23 → 26 (with `react-i18next` 15 → 17),
  and the build tool `vite` 5 → 6.

### Fixed
- Documentation: the volume snapshot explains how to check the volume name on
  installations that set `COMPOSE_PROJECT_NAME`.

## 1.0.8 — 2026-11-30

### Fixed
- Continuous integration: the smoke tests wait until `/readyz` answers through
  HAProxy, instead of failing with 503 when the application is slow to start.
- `ops/smoke.sh` no longer accepts an HTML error page on `/`.
- No change to the application: nothing to rebuild.

## 1.0.7 — 2026-11-30

### Fixed
- `ops/doctor.sh` follows the `/version` redirect and reports the application
  version instead of `?`.
- Documentation: the PostgreSQL volume snapshot now stops the database during the
  copy (on a replica in a 3-node cluster).
- No change to the application: nothing to rebuild.

## 1.0.6 — 2026-11-30

### Fixed
- Documentation: the volume names are `crispy_pg_data` and `crispy_etcd_data`,
  as set by the fixed project name; the snapshot command used the former name.
- Documentation: `ops/smoke.sh` expects a redirect (302) on `/version`.
- Documentation: a single explanation of why `ops/backup.sh` does not load `.env`.
- No change to the application: nothing to redeploy.

## 1.0.5 — 2026-11-30

### Changed
- Continuous integration: the image scan blocks only on critical
  vulnerabilities that have a published fix.
- Dependabot no longer proposes major version upgrades.
- No change to the application: nothing to redeploy.

## 1.0.4 — 2026-11-30

### Changed
- First version under git. Release archives are produced from the version tag.
- Editions named: Crispy Portal Original (community) and Crispy Portal Extra
  (enterprise).
- No change to the application: nothing to redeploy.

## 1.0.3 — 2026-11-30

### Changed
- Documentation: the `/version` command-line checks are removed. No change to the
  application: nothing to redeploy.

## 1.0.2 — 2026-11-30

### Changed
- Documentation: the update procedure no longer covers the folder renaming made
  in 1.0.1. No change to the application: nothing to redeploy.

## 1.0.1 — 2026-11-30

### Changed
- Cluster card: "this node" is now "answered this request", with an explanation
  on hover; shown in cluster mode only.
- The project folder is named `crispy` and the Docker Compose project name is
  fixed to `crispy`, whatever the folder name.
- The application displays its version number instead of `dev`.
- The release archive is named after the version: `crispy-portal-1.0.1.tar.gz`.
- Cluster update procedure: each step states on which node to run it.

### Fixed
- `ops/install.sh vip` no longer fails on keepalived 2.2.x (`Terminated`).

## 1.0.0 — 2026-11-30

First version: standalone and 3-node installation.
