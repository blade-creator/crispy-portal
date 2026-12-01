# Administration Guide — Crispy Portal

This guide covers day-to-day use of the web interface. For server installation and
operations, see `DEPLOYMENT.md`.

Admin access is reserved for users whose SSO groups include one of the configured
**admin groups**, and for the **local accounts** (section 8). The administration
panel opens from its icon in the top bar (route `/admin`).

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

Callback (ACS) URL to declare on the IdP side:
`https://<your-domain>/auth/saml/callback`.

> **Security:** keep "Require SAML assertion signing" enabled. When it is
> disabled, assertions are no longer verified cryptographically. In that case the
> IdP certificate can be left empty.

### Admin groups

List of the groups whose members get admin rights. A user is an admin if one of
their SSO groups appears in this list.

> First check which groups your IdP actually returns: setting
> `OIDC_DEBUG_CLAIMS=1` temporarily shows the received claims.

---

## 2. Tiles (shortcuts)

**Tiles** tab.

- **Add / edit**: name, URL, description, logo (URL **or** uploaded file ≤ 5 MB),
  open in a new tab, category.
- **Visibility by group**: with no group assigned → visible to **all**
  authenticated users. With one or more groups → visible to their members only.
  Filtering is done **on the server**: a forbidden tile never appears in the
  network response.
- **Reordering**: drag and drop (the order is saved).

Administrators see **all** tiles, regardless of group rules.

---

## 3. Categories

**Categories** tab (or while editing a tile). Each category has a name, a colour
and a position. Tiles without a category are grouped under "General". Deleting a
category does not delete its tiles (they move back to "General").

---

## 4. Appearance

**Appearance** tab — live preview:

- **Site**: title, logo (≤ 5 MB), background (plain colour or image ≤ 25 MB),
  accent colour.
- **Login page**: card background colour and opacity, border colour, title colour,
  colour and label of the SSO button.
- **Tiles / bar**: colours and opacity of the tiles and of the top bar.

---

## 5. Backup

**Backup** tab:

- **Export**: downloads the encrypted configuration (`.json.enc`).
- **Import**: replaces the whole current configuration. The same `APP_SECRET_KEY`
  is required to decrypt the SSO secrets.

See `DEPLOYMENT.md`, section "Backup and restore", for the complete strategy.

---

## 6. TLS

**TLS / Certificate** tab: switches between `proxy` and `native` mode, and uploads
the `cert.pem` / `key.pem` pair (native mode).

> **With the Docker deployment, stay in `proxy` mode** and do not upload a
> certificate here (uploading enables `native` mode, which is incompatible with
> HAProxy and the health check). HTTPS is configured in HAProxy or in a reverse
> proxy: see `DEPLOYMENT.md`, section "TLS (HTTPS)".

---

## 7. Audit

**Audit** tab: the last 100 administrative actions (who / what / when). The same
events are written as JSON to the container's standard output and can be forwarded
to a **syslog** collector (host, port, UDP/TCP).

Recorded actions: creation, change and deletion of tiles and categories, settings
updates, certificate upload, TLS mode change, configuration export and import,
logins and logouts.

---

## 8. Local accounts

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

## 9. Common troubleshooting

| Symptom | What to check |
|---------|---------------|
| "Access denied" after SSO login | The user belongs to no admin group. Check the groups returned by the IdP and the list of admin groups. |
| Groups are not received | Wrong claim or attribute name. Set `OIDC_DEBUG_CLAIMS=1` to see the received claims, or check the mapper on the IdP side. |
| Immediate logout / login loop | Over HTTPS, `SECURE_COOKIES` must be `true`; over HTTP, `false`. |
| SSO callback error (invalid URL) | Set `APP_BASE_URL` and declare the exact callback URL on the IdP side. |
| "File too large" on upload | Limits: logos 5 MB, background 25 MB, certificates 64 KB. |
