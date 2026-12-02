# Administration Guide — Crispy Portal

This guide covers day-to-day use of the web interface. For server installation and
operations, see `DEPLOYMENT.md`.

Admin access is reserved for users whose SSO groups include one of the configured
**admin groups**, and for the **local accounts** (section 9). The administration
panel opens from its icon in the top bar (route `/admin`).

## The portal (all users)

- **All** and **Favorites** tabs: the star shown when hovering a tile adds it to
  the user's own favorites.
- Language switcher **EN / FR** (English by default).

---

## 1. Authentication (SSO)

**Authentication** tab. Choose **OIDC** or **SAML** mode.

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

| Field | Description |
|-------|-------------|
| Entry point | SSO URL of the IdP (destination of the `AuthnRequest` messages). |
| Issuer (SP) | Identifier of this service (entityID), e.g. `crispy-portal`. |
| IdP certificate | Public X.509 certificate of the IdP (signature verification). |
| Groups attribute | SAML attribute carrying the groups (default `groups`). |
| Require SAML assertion signing | **Checked by default (recommended).** Uncheck only if the IdP does not sign — a warning is then displayed. |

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
Sign the assertions.

**Portal metadata.** The portal also publishes its own SAML metadata (SP) at
`https://<your-domain>/auth/saml/metadata`, without sign-in. Give this address to
the IdP (Keycloak: *Import client*, ADFS: *Add a relying party trust*, Entra ID:
upload the file), or open it and save the XML file. It carries the Entity ID and
the callback URL, so nothing has to be typed on the IdP side.

> **Security:** keep "Require SAML assertion signing" enabled. When it is
> disabled, assertions are no longer verified cryptographically. In that case the
> IdP certificate can be left empty.

### Admin groups

List of the groups whose members get admin rights. A user is an admin if one of
their SSO groups appears in this list.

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

---

## 2. Tiles (shortcuts)

**Tiles** tab.

- **Add / edit**: name, URL, description, logo (URL **or** uploaded file ≤ 5 MB),
  open in a new tab, category.
- **Visibility by group**: with no group assigned → visible to **all**
  authenticated users. With one or more groups → visible to their members only.
  Filtering is done **on the server**: a forbidden tile never appears in the
  network response.
- **Reordering**: the ↑ and ↓ arrows (the order is saved).
- **Finding tiles**: filters by name, URL and category; click a column title to
  sort the list.
- **Bulk actions**: tick several tiles to change their category, groups (replace,
  add or remove) or logo, or to delete them.
- **CSV import**: download the **CSV Template**, fill it in, then **Import CSV**.
  Separate several groups with `|`. A category must already exist, otherwise the
  tile is imported without one. Import adds tiles; it does not update existing
  ones. Rejected lines are listed with the reason.

Administrators see **all** tiles, regardless of group rules.

---

## 3. Categories

**Categories** tab (or while editing a tile). Each category has a name, a colour
and a position. Tiles without a category are grouped under "General". Deleting a
category does not delete its tiles (they move back to "General").

---

## 4. Appearance

**Appearance** tab, with a preview. Without any setting, the portal follows its
own design.

- **Identity**: portal name, logo (≤ 5 MB), size of the logos on the tiles.
- **Brand colours**: *structure* (sidebar, banner, titles) and *accent* (main
  button, active item, logo). The portal darkens a structure colour that is too
  light and chooses a readable text colour for the accent. **Reset** returns to
  the original colour.
- **Page background**: cream (default), a colour, or a picture (≤ 25 MB). On a
  picture or a dark colour, each section sits on a light panel.
- **Welcome banner**: show or hide it, replace its title and text. The title
  also appears on the sign-in page.
- **Sign-in page**: subtitle and label of the SSO button. It uses the name, logo
  and brand colours above; the page background does not apply to it.

Texts left empty are shown in the visitor's language.

Tiles take the colour of their category (**Categories** tab); a category left at
its initial colour gets one of the portal's own tints.

---

## 5. Backup

**Backup** tab:

- **Export**: downloads the encrypted configuration (`.json.enc`).
- **Import**: replaces the whole current configuration. The same `APP_SECRET_KEY`
  is required to decrypt the SSO secrets. The users' favorites are cleared.

The export contains neither the local accounts nor the audit log. The HTTPS
certificate is not exported and an import does not change the HTTPS options.

See `DEPLOYMENT.md`, section "Backup and restore", for the complete strategy.

---

## 6. HTTPS / Certificate

**HTTPS / Certificate** tab. See `DEPLOYMENT.md` §3 for the complete procedure.

- **Current certificate**: names covered, issuer, expiry date.
- **Upload a certificate**: either two PEM files (certificate followed by its
  intermediate certificates, and private key) or a PFX / P12 file, with the
  password if there is one. The key must match the certificate, which must be
  valid at that date. It is applied to all nodes without restart.
- **Back to the self-signed certificate**: removes yours.
- **Public HTTPS port**: the port on which browsers reach the portal over HTTPS.
  Keep 443 unless a router or firewall forwards another port (for example 8443)
  to the portal.
- **Redirect HTTP to HTTPS**: sends visitors to the public HTTPS port. It can
  only be enabled (or its port changed) from a page open over HTTPS on that port.
  The health checks (`/healthz`, `/readyz`, `/version`) stay on HTTP.
- **HSTS**: browsers then refuse HTTP for this address for one year. Needs the
  redirect and a certificate that is not self-signed. Disabling it tells
  returning browsers to forget it, but only if they can still reach the portal
  over HTTPS.

Over HTTPS you sign in separately from HTTP: the session cookies differ.

---

## 7. Audit

**Audit** tab: the last 100 administrative actions (who / what / when). The same
events are written as JSON to the container's standard output and can be forwarded
to a **syslog** collector (host, port, UDP/TCP). Loopback, link-local and cloud
metadata addresses are refused as a destination.

Recorded actions:

- tiles opened by users, and creation, change, deletion, bulk change and CSV
  import of tiles;
- categories, settings, logo and background changes;
- certificate upload and removal, HTTPS options, configuration export and import;
- SSO and local sign-ins, sign-outs;
- local accounts: failed sign-ins, locks, recovery code used, verification set
  up, and every management action (including `ops/admin.sh`).

The columns can be sorted and searched.

---

## 8. System

**System** tab (read-only), with a **Refresh** button:

- **Cluster**: standalone or high availability, overall status, database leader,
  and the state of the application, etcd and the database on each node (see
  `DEPLOYMENT.md` §2.6).
- **Application**, **Database**: version, build date, primary or replica, applied
  migrations.
- **Backups**: date of the last `ops/backup.sh` run.
- **Security / CVE**: result of the last `ops/scan.sh` run, with the list of
  vulnerabilities, searchable, and a filter for those without a fix.
- **Deployed images**.

---

## 9. Local accounts

Local accounts are administrators that do not depend on SSO, to keep access when
the identity provider is down. They sign in at `/debug-admin` with a password
(12 characters minimum) **and** a code from an authenticator app.

**Local accounts** tab:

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

If nobody can sign in, use the server (any node): `ops/admin.sh` (see
`OPERATIONS.md`). Local accounts are not part of the configuration export; they
are included in database backups (`ops/backup.sh`).

---

## 10. Common troubleshooting

| Symptom | What to check |
|---------|---------------|
| "Access denied" after SSO login | The user belongs to no admin group. Check the groups returned by the IdP and the list of admin groups. |
| Local sign-in: "incorrect credentials, or account temporarily locked" | Wrong password, or the account is locked: another administrator uses **Unlock**, or run `ops/admin.sh unlock <email>`. |
| Verification code always refused | The clock of the phone or of a node is wrong. Check `timedatectl` on each node (NTP). |
| Lost phone and no recovery code | Another administrator uses **Reset verification**, or run `ops/admin.sh reset-otp <email>`. |
| "Too many login attempts" | Limit of failed attempts reached: wait 15 minutes (see `OPERATIONS.md`). |
| Groups are not received | Wrong claim or attribute name. With OIDC, set `OIDC_DEBUG_CLAIMS=1` to see the received claims in the logs; also check the mapper on the IdP side. |
| Immediate logout / login loop | `SECURE_COOKIES=true` in `.env` while the page is on HTTP: remove the line. Behind a reverse proxy, it must send `X-Forwarded-Proto`. |
| Browser blocks the page with an HSTS error, no way to continue | HSTS applies to a name on **every port**: another application on that name (or the parent domain) enabled it. Install a certificate the browser trusts for that name, or use another name. |
| SSO sign-in fails after switching to HTTPS | Set `APP_BASE_URL` to the `https://` address, declare that callback URL on the IdP and enable the redirect. |
| SSO callback error (invalid URL) | Set `APP_BASE_URL` and declare the exact callback URL on the IdP side. |
| SSO sends the browser back to the old name or to port 443 | `APP_BASE_URL` must hold the exact public address, port included (`https://name:8443`), and the container must be recreated: `sudo docker compose up -d --force-recreate app` (a `restart` does not re-read `.env`). |
| "File too large" on upload | Limits: logos 5 MB, background 25 MB, certificate files 64 KB. |
