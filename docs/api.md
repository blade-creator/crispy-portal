# Public API

The public API lets scripts and external tools (Ansible, Terraform, a CI
pipeline, an inventory) create, change and delete the **tiles** (applications)
and **categories** of the portal. Available since version 1.15.0.

The full reference, readable by Postman, Swagger UI, Insomnia or a client
generator, is [openapi.yaml](openapi.yaml). This guide explains how to switch
the API on, create a token, and use it safely.

## Contents

- [Switch the API on](#switch-the-api-on)
- [Create a token](#create-a-token)
- [First request](#first-request)
- [Applications](#applications)
- [Categories](#categories)
- [Errors](#errors)
- [Limits](#limits)
- [Security](#security)
- [Examples](#examples)
  - [Ansible](#ansible)
  - [Shell: create the tile only if it does not exist](#shell-create-the-tile-only-if-it-does-not-exist)
  - [Python](#python)
- [Troubleshooting](#troubleshooting)

---

## Switch the API on

The API is **off** after installation: every address under `/api/v1` answers
404, as if it did not exist. An installation that does not need it exposes
nothing more.

In **Administration → API**, click **Switch the API on**. The same button
switches it off: every token is then refused at once, without being deleted,
and accepted again when the API is switched back on. Both actions are written
to the audit log.

The API address is shown on that screen: `https://<portal>/api/v1`.

## Create a token

In **Administration → API → New token**:

| Field | What to choose |
|---|---|
| Name | The tool that will use it (`Ansible production`, `Inventory script`). It appears in the audit log next to every change. |
| Rights | **Read only**: GET requests only. **Read and write**: also create, change and delete. Give each tool the least it needs. |
| Lifetime | 30 days, 90 days or 1 year. A token always expires; the screen points out the tokens that expire within 14 days. |
| Allowed addresses | Optional. One address or network per line (`192.0.2.7`, `198.51.100.0/24`, IPv6 too). The token is refused from anywhere else. Empty: any address. |

The token (`cpt_` followed by 43 characters) is shown **once**, right after
its creation. Copy it into the secrets store of the tool (Ansible Vault, CI
secret variable, password manager), never into a code repository. The portal
keeps only its SHA-256 fingerprint: nobody can show it again, and a copy of the
database gives no usable token.

Lost a token, or a tool no longer needs it? **Delete** it: it stops working at
once. Then create a new one if needed.

Each token shows its first characters (`cpt_Ab3d…`), when and from which
address it was last used.

## First request

Every request carries the token in the `Authorization` header:

```bash
TOKEN=cpt_...        # better: read it from a file or a secret variable
curl -H "Authorization: Bearer $TOKEN" https://portal.example.com/api/v1/token
```

```json
{ "name": "Ansible production", "prefix": "cpt_Ab3d", "scope": "write", "expires_at": "2027-03-15T10:00:00.000Z" }
```

`GET /api/v1/token` is the easiest way to check a token, its rights and its
expiry date.

The portal's session cookie does **not** open the API: being signed in to the
administration in the same browser gives no access to `/api/v1`.

## Applications

An application (a tile) looks like this:

```json
{
  "id": 42,
  "name": "Wiki",
  "url": "https://wiki.example.com",
  "description": "Team documentation",
  "logo_url": "/uploads/0f1e2d3c4b5a69788796a5b4c3d2e1f0",
  "open_new_tab": true,
  "sort_order": 0,
  "category_id": 3,
  "groups": ["staff"],
  "created_at": "2026-12-15T10:00:00.000Z",
  "kind": "link",
  "expires_at": null,
  "file": null
}
```

| Field | Rule | Default |
|---|---|---|
| `name` | 1 to 100 characters. Required. | |
| `url` | Any address a browser opens (https, rdp, ssh, mailto…) except `javascript:`, `data:` and `vbscript:`. Required. | |
| `description` | 300 characters at most. | `""` |
| `logo_url` | Empty, an `/uploads/…` address of this portal, or an `http(s)://` address. | `""` |
| `open_new_tab` | `true` or `false`. | `true` |
| `sort_order` | Integer; tiles are sorted by it, then by id. | `0` |
| `category_id` | Id of an existing category, or `null`. | `null` |
| `groups` | Groups (from the identity provider) that see the tile, 100 at most. Empty: everyone. | `[]` |
| `expires_at` | End of the access, for example `2027-01-31T23:00:00Z`: users no longer see the tile after it. `null`: no end. | `null` |

`kind` and `file` can only be read. A tile of kind `file` gives a file to
download ([File tiles](administration.md#file-tiles)): `file` is then
`{ "name": "server.rdp", "size": 2048 }` and `url` is empty. The file is uploaded
in the interface. The API can change the other fields of such a tile with
`PATCH`, and delete it.

| Request | Rights | What it does |
|---|---|---|
| `GET /api/v1/apps` | read | Every application, whatever its groups. `?category_id=3` for one category, `?category_id=none` for those without one. |
| `GET /api/v1/apps/{id}` | read | One application. |
| `POST /api/v1/apps` | write | Creates an application: `201`, the application, and its address in `Location`. |
| `PUT /api/v1/apps/{id}` | write | **Replaces** the application: a field left out takes its default value (no `groups`: visible to everyone). Exception: without `expires_at`, the end date is kept. |
| `PATCH /api/v1/apps/{id}` | write | Changes only the fields given. |
| `DELETE /api/v1/apps/{id}` | write | Deletes the application: `204`. |
| `PUT /api/v1/apps/{id}/logo` | write | Uploads its logo (`multipart/form-data`, field `logo`; PNG, JPEG, SVG, WebP or GIF, 5 MB at most). |
| `DELETE /api/v1/apps/{id}/logo` | write | Removes its logo. |

```bash
# Create
curl -X POST https://portal.example.com/api/v1/apps \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Wiki","url":"https://wiki.example.com","category_id":3,"groups":["staff"]}'

# Change the address only
curl -X PATCH https://portal.example.com/api/v1/apps/42 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://wiki2.example.com"}'

# Logo
curl -X PUT https://portal.example.com/api/v1/apps/42/logo \
  -H "Authorization: Bearer $TOKEN" -F "logo=@wiki.png;type=image/png"

# Delete
curl -X DELETE https://portal.example.com/api/v1/apps/42 -H "Authorization: Bearer $TOKEN"
```

Unknown fields are refused (`400`): a typing mistake (`"gruops"`) never goes
unnoticed.

## Categories

```json
{ "id": 3, "name": "Development", "color": "#2563eb", "sort_order": 0, "app_count": 5 }
```

| Field | Rule | Default |
|---|---|---|
| `name` | 1 to 60 characters. Required. | |
| `color` | `#` and 6 hexadecimal digits. | `#6366f1` |
| `sort_order` | Integer. | `0` |

| Request | Rights | What it does |
|---|---|---|
| `GET /api/v1/categories` | read | Every category, with its number of applications (`app_count`). |
| `GET /api/v1/categories/{id}` | read | One category. |
| `POST /api/v1/categories` | write | Creates a category: `201`. |
| `PUT /api/v1/categories/{id}` | write | Replaces it (a field left out takes its default value). |
| `PATCH /api/v1/categories/{id}` | write | Changes only the fields given. |
| `DELETE /api/v1/categories/{id}` | write | Deletes it: `204`. Its applications stay, without a category. |

## Errors

An error is a JSON object with a message in English and, for the cases a script
may want to handle, a stable `code`:

```json
{ "error": "url: This address type is not allowed", "code": "invalid_body" }
```

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_body` | A field is missing or invalid; the message names it. |
| 400 | `invalid_json` | The body is not valid JSON. |
| 400 | `invalid_query` | Invalid `category_id` filter. |
| 400 | `invalid_file` | The logo is not a PNG, JPEG, SVG, WebP or GIF image. |
| 401 | `token_missing` | No `Authorization: Bearer` header. |
| 401 | `token_invalid` | Unknown token (mistyped, or deleted). |
| 401 | `token_expired` | Expired token: create a new one. |
| 403 | `address_not_allowed` | The token is limited to other addresses. The message gives the address the portal saw. |
| 403 | `read_only_token` | A read token tried to change something. |
| 404 | `not_found` | No such object, no such address, or **the API is switched off**. |
| 409 | `file_tile` | `PUT`, or a change of `url`, on a tile that gives a file. |
| 413 | `too_large` | Body over 100 KB, or logo over 5 MB. |
| 429 | | Too many requests: wait (see the `RateLimit` headers). |

## Limits

| Limit | Value |
|---|---|
| Requests per token | 120 per minute |
| Requests per address, whole portal | 200 per minute |
| Request body | 100 KB (logo: 5 MB) |
| Tokens | 50 |
| Allowed addresses per token | 20 |
| Token lifetime | 30, 90 or 365 days |

## Security

What protects the API, and why:

- **Off until needed.** An installation that does not use it answers 404 on
  `/api/v1`. One click switches it off in an emergency.
- **One token per tool, least rights.** A read-only token cannot change
  anything; a stolen inventory token does no harm.
- **Tokens that expire.** At most one year. A forgotten token does not stay
  valid for ever.
- **Only a fingerprint is stored.** A token is 256 random bits; the database
  holds its SHA-256. A copy of the database or of a backup gives no usable
  token. The configuration export does not contain the tokens nor the switch.
- **Address lists that cannot be fooled.** The address compared with the list
  is the one HAProxy saw. Since 1.15.0 the portal ignores what a client writes
  itself in `X-Forwarded-For`. Behind a reverse proxy, the address seen is the
  proxy's: list the proxy, or limit the access on the proxy itself.
- **No session cookie.** The API accepts only the `Authorization` header, which
  a page from another site cannot make a browser send: no cross-site request
  forgery, and the administration session never opens the API.
- **Strict input.** Unknown fields are refused, tile addresses cannot run code
  in the portal (`javascript:`…), logos are images only and are served with a
  sandbox (an SVG cannot run anything).
- **Everything is traced.** Each change is in the audit log (and sent to
  syslog when enabled) under the token's name (`api:cpt_Ab3d`), with
  `"via": "api"`. Creating or deleting a token, switching the API on or off
  are traced too.
- **HTTPS.** The token travels in every request: use the API over HTTPS only
  (see [HTTPS](https.md)).

Good practice: store tokens in a secrets store, give each tool its own token,
limit it to the addresses of the machines that run the tool, and delete the
tokens that are no longer used.

## Examples

### Ansible

```yaml
- name: Tile of the wiki
  ansible.builtin.uri:
    url: "https://portal.example.com/api/v1/apps"
    method: POST
    headers:
      Authorization: "Bearer {{ portal_api_token }}"   # from Ansible Vault
    body_format: json
    body:
      name: Wiki
      url: https://wiki.example.com
      groups: [staff]
    status_code: 201
```

### Shell: create the tile only if it does not exist

```bash
#!/bin/sh
set -eu
API=https://portal.example.com/api/v1
AUTH="Authorization: Bearer $(cat /run/secrets/portal_token)"
if ! curl -fsS -H "$AUTH" "$API/apps" | grep -q '"url":"https://wiki.example.com"'; then
  curl -fsS -X POST -H "$AUTH" -H "Content-Type: application/json" \
    -d '{"name":"Wiki","url":"https://wiki.example.com"}' "$API/apps"
fi
```

### Python

```python
import os, requests

api = "https://portal.example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {os.environ['PORTAL_TOKEN']}"

category = session.post(f"{api}/categories", json={"name": "Monitoring"}).json()
session.post(f"{api}/apps", json={
    "name": "Grafana", "url": "https://grafana.example.com", "category_id": category["id"],
}).raise_for_status()
```

## Troubleshooting

| Symptom | What to do |
|---|---|
| Every request answers 404 | The API is off: **Administration → API → Switch the API on**. Check the address too: `/api/v1/…`. |
| 401 `token_invalid` | The token was mistyped, cut when copied, or deleted. Check it with `GET /api/v1/token`; otherwise create a new one. |
| 401 `token_expired` | Create a new token and replace it in the tool; delete the old one. |
| 403 `address_not_allowed` | The message gives the address the portal saw. Behind a reverse proxy or a NAT, it is the address of the proxy or of the NAT: list that one. |
| 403 `read_only_token` | The token is read only: create a read and write token for this tool. |
| 400 `invalid_body` with a field name | The message says which field and why. Unknown fields are refused: check their spelling. |
| 429 | More than 120 requests per minute for this token: slow down or wait a minute. |
