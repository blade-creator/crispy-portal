# Administration (web interface)

This guide covers day-to-day use of the web interface. For the server side, see
the [documentation index](README.md).

Admin access is reserved for users whose SSO groups include one of the configured
**admin groups**, and for the [local accounts](#local-accounts). The
administration screens are listed in the **Administration** group of the side
menu (route `/admin`).

## Contents

- [The portal (all users)](#the-portal-all-users)
- [Authentication (SSO)](#authentication-sso)
  - [OIDC (Keycloak, Azure AD, Okta…)](#oidc-keycloak-azure-ad-okta)
  - [SAML 2.0](#saml-20)
  - [Admin groups](#admin-groups)
  - [Administrators' session](#administrators-session)
- [Tiles](#tiles)
  - [File tiles](#file-tiles)
- [Categories](#categories)
- [Appearance](#appearance)
- [Backup](#backup)
- [HTTPS / Certificate](#https--certificate)
- [Audit](#audit)
  - [Log retention](#log-retention)
- [System](#system)
- [Local accounts](#local-accounts)
- [API](#api)
- [Troubleshooting](#troubleshooting)

---

## The portal (all users)

- **My applications**: the tiles the user is allowed to see, with a welcome
  banner, a search field and category filters.
- **Favorites**: the star on a tile adds it to the user's own favorites.
- Language switcher **EN / FR** in the top bar (English by default).
- The user's name and the sign-out button are at the bottom of the side menu.

---

## Authentication (SSO)

**Authentication** screen. Choose **OIDC** or **SAML** mode. Only the selected
mode signs people in: the sign-in addresses of the other one are refused, even
if it is still configured.

### OIDC (Keycloak, Azure AD, Okta…)

| Field | Description |
|-------|-------------|
| Issuer | Base URL of the realm (e.g. `https://kc.example.com/realms/company`). The discovery button automatically reads `/.well-known/openid-configuration`. |
| Client ID | Identifier of the client created in the IdP. |
| Client secret | Client secret (**encrypted at rest** in the database). |
| Groups claim | Name of the claim containing the groups (default `groups`). |
| Additional scopes | Scopes on top of `openid email profile` (e.g. `groups`). |

On the IdP side, declare the redirect URL:
`https://<your-domain>/auth/oidc/callback`.

### SAML 2.0

SAML needs `APP_BASE_URL` in `.env` (the public address of the portal, with its
port if it is not 443): the callback address and the portal's metadata are built
from it, never from the address the browser used. Without it, the screen shows a
warning and SAML sign-in is refused.

| Field | Description |
|-------|-------------|
| Entry point | SSO URL of the IdP (destination of the `AuthnRequest` messages). |
| Issuer (SP) | Identifier of this service (entityID), e.g. `crispy-portal`. |
| IdP certificate | Public X.509 certificate of the IdP (signature verification). Always required. |
| Groups attribute | SAML attribute carrying the groups (default `groups`). |
| Require SAML assertion signing | **Checked by default (recommended).** Uncheck only if the IdP signs the whole response and cannot sign the assertion. |

**Import the IdP metadata.** Instead of typing the entry point and the
certificate, enter the address of the IdP metadata (for Keycloak:
`https://<keycloak>/realms/<realm>/protocol/saml/descriptor`) and click **Fetch**,
or choose the metadata XML file (useful when the IdP is not reachable from the
portal or uses a private certificate authority). The entry point (HTTP-Redirect
binding) and the signing certificate(s) are filled in; check them, then save.
Nothing is saved before you do, and every field can still be entered by hand.
If the IdP publishes two certificates (key rollover), both are kept.

**Values to declare on the IdP.** The screen shows the values to copy: the
callback (ACS) URL `https://<your-domain>/auth/saml/callback` (POST binding) and
the Entity ID / audience, which is the Issuer field. Any Name ID format
is accepted (the portal does not impose one). The user's e-mail is read from the
`email` (or `mail`) attribute, so add an attribute mapper for it (Keycloak: *User
Property*, property `email`), plus a group mapper named like the Groups attribute.
**Sign the assertions** (Keycloak: *Sign assertions*, in the settings of the client).

**Portal metadata.** The portal also publishes its own SAML metadata (SP) at
`https://<your-domain>/auth/saml/metadata`, without sign-in. Give this address to
the IdP (Keycloak: *Import client*, ADFS: *Add a relying party trust*, Entra ID:
upload the file), or open it and save the XML file. It carries the Entity ID and
the callback URL, so nothing has to be typed on the IdP side.

Import the metadata from an `https://` address, or from the file: over
`http://` the screen warns that the metadata, and the certificate it carries,
could be changed on the way.

> **Security:** keep "Require SAML assertion signing" enabled. When it is
> disabled, a signature on the whole response is accepted instead of one on the
> assertion. A response with no signature at all is **always refused**, and the IdP
> certificate is needed in both cases.

### Admin groups

List of the groups whose members get admin rights. A user is an admin if one of
their SSO groups appears in this list.

The groups are read from the identity provider at sign-in. **The admin rights
are checked again one hour after sign-in**: when an administrator opens an
admin screen after that, the portal sends them through the identity provider
again (usually without a prompt, as its own session is still open), reads their
groups, and brings them back to the screen. Someone removed from the admin group
on the identity provider therefore loses the admin rights within an hour, even if
they keep using the portal. Plain users and local administrator accounts are not
affected.

> **Set at least one admin group**: matching the email of
> `ADMIN_BOOTSTRAP_EMAIL` does not make an SSO user an admin.
>
> To check which groups your IdP actually returns: `/auth/me/claims` shows the
> groups (and, with OIDC, all the claims) of the signed-in administrator. For a
> user who gets no admin rights, with OIDC, set `OIDC_DEBUG_CLAIMS=1` in `.env`
> (temporarily): the groups received at each sign-in appear in the application
> logs.

The **Discover** button refuses addresses of the server itself (loopback),
link-local and cloud metadata addresses. Private network addresses are allowed.

### Administrators' session

An administrator, local or SSO, is signed out:

- after **30 minutes without activity**. The time is set in this screen, from 5 to
  240 minutes. A message warns them one minute before, with a button to stay
  signed in;
- **4 hours after the sign-in** in all cases, even while working. A message warns
  them five minutes before.

Clicking, scrolling or typing in the portal counts as activity; a page left open
does not, even one that refreshes itself. The limits apply to all the screens of
the portal, home page included, and each end is recorded in the audit log
(`auth.timeout`). They are checked by the server: closing the browser or the
computer changes nothing.

> **SSO administrators:** the portal closes its own session, not the one of the
> identity provider. As long as that one is open, **Sign in with SSO** may let
> them back in without a password. To ask for it more often, shorten the session
> on the identity provider.

Plain users keep the general limit, 8 hours without activity
(`SESSION_MAX_AGE_HOURS`, see
[Optional variables](install-standalone.md#optional-variables)).

---

## Tiles

**Tiles** screen.

- **Add**: a tile **opens an address** or **gives a file** (see [File tiles](#file-tiles)).
- **Edit**: name, URL or file, description, logo (URL **or** uploaded file ≤ 5 MB),
  open in a new tab, category (optional).
- **Visibility by group**: with no group assigned → visible to **all**
  authenticated users. With one or more groups → visible to their members only.
  Filtering is done **on the server**: a forbidden tile never appears in the
  network response.
- **Last day** (optional): for a temporary access. After that day, users no longer
  see the tile. Administrators still see it in this screen, marked as ended, and
  can change the date.
- **Reordering**: the ↑ and ↓ arrows (the order is saved).
- **Finding tiles**: filters by name, address or file, and category; click a column title to
  sort the list.
- **Bulk actions**: tick several tiles to change their category, groups (replace,
  add or remove) or logo, or to delete them.
- **CSV import**: download the **CSV Template**, fill it in, then **Import CSV**.
  Separate several groups with `|`. A category must already exist, otherwise the
  tile is imported without one. Import adds tiles; it does not update existing
  ones. Rejected lines are listed with the reason.

Administrators see **all** tiles, regardless of group rules.

### File tiles

A tile can give a file to download instead of opening an address: an RDP
connection for a team, a guide in PDF for everyone. Choose **Gives a file**,
then the file (100 MB at most), the groups and, if needed, the last day.

- **Who can download**: the members of the groups of the tile, and
  administrators. The server checks it at every download, so a copied address is
  useless to anyone else. **With no group, everyone who signs in can download the
  file.**
- **Replace a file**: edit the tile and choose another file. The old one is
  deleted. Deleting the tile deletes its file.
- **Accepted files**: the list of extensions is at the bottom of the **Tiles**
  screen (at first: `rdp`, `ica`, `jnlp`, `vnc`, `remmina`, `pdf`). Programs,
  scripts, disk images, web pages and Office files with macros are always
  refused, even renamed for the most common programs. The portal does **not** scan
  files for viruses, and does not look inside archives: allow `zip` only if you
  need it.
- **Saved password**: the portal warns you when a connection file (`rdp`, `ica`,
  `vnc`, `remmina`) contains one. Everyone who sees the tile would receive it:
  save the connection again without it.
- **Large files**: a file is copied to every server of a cluster and into every
  nightly backup. 30 backups are kept, so 100 MB takes about 3.4 GB of disk
  space. Above 10 MB, the portal shows this figure.
- **Storage**: encrypted in the database with `APP_SECRET_KEY`. If this key is
  lost, the files cannot be read any more: upload them again.
- **CSV import** creates link tiles only.

---

## Categories

**Categories** screen (or while editing a tile). Each category has a name, a colour
and a position. Tiles without a category are grouped under "General". Deleting a
category does not delete its tiles (they move back to "General").

---

## Appearance

**Appearance** screen, with a preview. Without any setting, the portal follows its
own design.

- **Identity**: portal name, logo (≤ 5 MB), size of the logos on the tiles.
- **Brand colours**: *structure* (sidebar, banner, titles) and *accent* (main
  button, active item, logo). The portal darkens a structure colour that is too
  light and chooses a readable text colour for the accent. **Reset** returns to
  the original colour.
- **Page background**: cream (default), a colour, or a picture (≤ 25 MB). On a
  picture or a dark colour, each section sits on a light panel.
- **Banner and sign-in page**: show or hide the welcome banner, replace its
  title and text (the title also appears on the sign-in page); subtitle and label
  of the SSO button of the sign-in page. The sign-in page uses the name, logo
  and brand colours above; the page background does not apply to it.
- **Picture of the sign-in page** (≤ 25 MB): replaces the drawing and fills the
  right half of the page, which phones do not show. The preview shows it before
  you save. The title can be hidden, for a picture that already holds text. Like
  the logo, **anyone who can reach the portal can see it**, without signing in.

Texts left empty are shown in the visitor's language.

Tiles take the colour of their category (**Categories** screen); a category left at
its initial colour gets one of the portal's own tints.

---

## Backup

**Backup** screen:

- **Export**: downloads the encrypted configuration (`.json.enc`).
- **Import**: replaces the whole current configuration. The same `APP_SECRET_KEY`
  is required to decrypt the SSO secrets. The users' favorites are cleared.
- **Files of the tiles**: the export contains the tiles, not their files. On the
  same portal, an import puts the files back on their tiles. On another portal,
  the file tiles are created without their file, hidden from users, until you
  upload it again.

The export also carries the Syslog destination, the audit log retention, the
time limit of the administrators' session and the lock policy of the local
accounts. It contains neither the local accounts nor the audit log, nor the API
tokens and the API switch, nor the date of the last backup and vulnerability
scan, which belong to each installation. The HTTPS certificate is not exported
and an import does not change the HTTPS options.

See [Backup and restore](backup-restore.md) for the complete strategy.

---

## HTTPS / Certificate

**HTTPS / Certificate** screen. See [HTTPS](https.md) for the complete procedure.

- **Current certificate**: names covered, issuer, expiry date.
- **Upload a certificate**: either two PEM files (certificate followed by its
  intermediate certificates, and private key) or a PFX / P12 file, with the
  password if there is one. The key must match the certificate, which must be
  valid at that date. It is applied to all nodes without restart.
- **Automatic certificate**: gets a certificate from Let's Encrypt or another
  ACME authority, proven by DNS records, and renews it. You create the records
  (a banner asks for the new ones at each renewal), or the portal creates them
  through your domain host (OVHcloud, Cloudflare, Gandi, IONOS). See
  [HTTPS — Automatic certificate](https.md#automatic-certificate-lets-encrypt-or-another-acme-authority).
- **Certificate from your internal authority (CSR)**: the portal prepares a
  request, your authority signs it, you upload the answer. See
  [HTTPS — Internal authority (CSR)](https.md#with-a-certificate-from-your-internal-authority-csr).
- **Prepare the renewal**: the same request again, from the certificate in use.
- **Reminders**: a certificate that nothing renews automatically is announced 30
  days before it expires (banner, audit log, Syslog).
- **Back to the self-signed certificate**: removes yours (and stops the automatic
  renewal).
- **Public HTTPS port**: the port on which browsers reach the portal over HTTPS.
  Keep 443 unless a router or firewall forwards another port (for example 8443)
  to the portal.
- **Redirect HTTP to HTTPS**: sends visitors to the public HTTPS port, under
  the same name when it is one the portal knows (the name of `APP_BASE_URL`, the
  virtual IP, a node address), otherwise under the name of `APP_BASE_URL`. It can
  only be enabled (or its port changed) from a page open over HTTPS on that port.
  The health checks (`/healthz`, `/readyz`, `/version`) stay on HTTP.
- **HSTS**: browsers then refuse HTTP for this address for one year. Needs the
  redirect and a certificate that is not self-signed. Disabling it tells
  returning browsers to forget it, but only if they can still reach the portal
  over HTTPS.

Over HTTPS you sign in separately from HTTP: the session cookies differ.

---

## Audit

**Audit** screen: the last 500 actions (who / what / when). The same
events are written as JSON to the container's standard output and can be forwarded
to a **syslog** collector (host, port, UDP/TCP; see
[Network flows](network.md#from-the-portal-in-daily-use)). Loopback, link-local and cloud
metadata addresses are refused as a destination.

Recorded actions:

- tiles opened by users, and creation, change, deletion, bulk change and CSV
  import of tiles;
- files: upload, download by a user, change of the accepted extensions;
- categories, settings, logo, background and sign-in picture changes;
- certificate upload and removal, certificate requests, reminders before a
  certificate expires, HTTPS options, configuration export and import;
- automatic certificate: settings, certificate obtained, failures, records to
  create or created through the domain host (details in
  [HTTPS — Renewal](https.md#renewal));
- the audit log itself: retention changes and purges (see below);
- SSO and local sign-ins, sign-outs, and administrators' sessions ended by a
  [time limit](#administrators-session);
- local accounts: failed sign-ins, locks, recovery code used, verification set
  up, and every management action (including `ops/admin.sh`);
- API: switched on or off, token created or deleted; the changes made through
  the API appear under the token's name (see [API](#api)).

The columns can be sorted. The search looks in the user, the detail and the
technical name of the action (`auth.timeout`, `tls.cert_upload`, `app.delete`…),
not in the label shown on the screen.

### Log retention

The audit log is stored in the database: it is copied to every node and into
every backup. The **Log retention** card sets how long events are kept: 3
months, 6 months, **1 year (default)**, 2, 3 or 5 years, or unlimited. Older
events are deleted automatically (one hour after the application starts, then
every 6 hours), by one node at a time;
each deletion is itself recorded (**Log purge**, with the number of events),
and so is a change of the duration.

The card shows what the log really weighs, to choose from facts: number of
events, size in the database, oldest event, current rate per day, and the
estimated size for the chosen duration (per year when unlimited), plus the size
of the whole database.

Data protection rules (the GDPR in the European Union, for example) usually
ask to keep access logs no longer than needed; 6 months to 1 year is a common
practice. Check the rules that apply to your organisation. To keep them longer
without weighing down the database, turn on **Syslog**: each event is sent to the
collector as it happens, the purge does not touch what the collector received.

---

## System

**System** screen (read-only), with a **Refresh** button:

- **Cluster**: standalone or high availability, overall status, database leader,
  and the state of the application, etcd and the database on each node (see
  [Check the cluster](install-cluster.md#check-the-cluster)).
- **Application**, **Database**: version, build date, primary or replica, applied
  migrations.
- **Backups**: date of the last `ops/backup.sh` run.
- **Security / CVE**: result of the last `ops/scan.sh` run, with the list of
  vulnerabilities, searchable, and a filter for those without a fix.
- **Logs and storage**: size of the database and of the audit log (with its
  retention), and the logs of the containers: their limit (3 files of 10 MB per
  container, 120 MB at most per node), their location on the node
  (`/var/lib/docker/containers/<id>/<id>-json.log` in Docker's default folder),
  and two commands to copy that show the exact path and the real size of each
  file, even when Docker's folder was moved. Run them from the Crispy Portal
  folder of a node. `sudo sh ops/doctor.sh` shows them too.
- **Deployed images**.

---

## Local accounts

Local accounts are administrators that do not depend on SSO, to keep access when
the identity provider is down. They sign in at `/debug-admin` with a password
(12 characters minimum) **and** a code from an authenticator app.

**Local accounts** screen:

- **Add**: enter the email and a temporary password (the **Generate** button
  creates one), and give it to the person through a safe channel. At first
  sign-in they choose their password, scan a QR code and receive **10 recovery
  codes**, each usable once instead of the app.
- **Reset password** / **Reset verification** (lost phone): ends the account's
  sessions; the person sets it up again at next sign-in.
- **Delete**: the last local account cannot be deleted.
- **Brute-force protection**: after a number of failures (3–10, default 5) the
  account is locked for a duration (default 15 minutes). **Unlock** removes the
  lock at once. A limit on attempts per address always applies as well.

If nobody can sign in, use the server (any node): `sudo sh ops/admin.sh` (see the
[script reference](scripts.md#opsadminsh--recover-the-access-to-the-administration)).
Local accounts are not part of the configuration export; they are included in
database backups (`ops/backup.sh`).

---

## API

The **API** screen manages the public API, which lets scripts and external
tools (Ansible, Terraform, CI…) create, change and delete tiles and categories.
Full guide: [Public API](api.md).

- **Switch the API on / off**: off after installation (`/api/v1` then answers
  404). Switching it off blocks every token at once, without deleting them.
- **New token**: a name (the tool that will use it), the rights (**Read only**
  or **Read and write**), a lifetime (30 days, 90 days or 1 year) and,
  optionally, the addresses or networks it is accepted from. The token is shown
  **once**: copy it into the tool's secrets store.
- Each token shows its first characters, its expiry date, and when and from
  which address it was last used. Tokens expiring within 14 days are pointed out.
- **Delete** revokes a token at once.

Tokens are not part of the configuration export; only their fingerprint is in
the database backups. Every change made through the API is in the
[audit log](#audit) under the token's name.

---

## Troubleshooting

Sign-in problems, SSO errors, HSTS and upload limits are listed in
[Troubleshooting — Sign-in and web interface](troubleshooting.md#sign-in-and-web-interface).
