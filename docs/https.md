# HTTPS

HAProxy listens on **80** and **443** on every node. At installation, port 443
uses a **self-signed** certificate (browsers show a warning). The screen used in
the web interface is described in
[Administration — HTTPS / Certificate](administration.md#https--certificate).

## Contents

- [With your own certificate (no reverse proxy)](#with-your-own-certificate-no-reverse-proxy)
- [With a certificate from your internal authority (CSR)](#with-a-certificate-from-your-internal-authority-csr)
  - [Renewal and reminders](#renewal-and-reminders)
- [Automatic certificate (Let's Encrypt or another ACME authority)](#automatic-certificate-lets-encrypt-or-another-acme-authority)
  - [Before you start](#before-you-start)
  - [Getting the first certificate](#getting-the-first-certificate)
  - [Renewal](#renewal)
  - [Records created by the portal](#records-created-by-the-portal)
  - [Internal authority, ZeroSSL (EAB)](#internal-authority-zerossl-eab)
- [HTTPS published on another port](#https-published-on-another-port)
- [Behind a reverse proxy (NGINX, Traefik, F5…)](#behind-a-reverse-proxy-nginx-traefik-f5)
- [Problems](#problems)

---

## With your own certificate (no reverse proxy)

Everything is done in the web interface, **HTTPS / Certificate** screen: no file
to copy on the nodes, no restart.

1. Make sure the portal's name (DNS) points to the virtual IP (or to the node).
2. Open `https://<name>/admin` and upload the certificate: PEM files (certificate
   with its intermediate certificates, and key) or a PFX / P12 file.
3. Set `APP_BASE_URL=https://<name>` in the `.env` of every node, declare the new
   callback URL in the identity provider, then recreate the app container with
   `sudo docker compose up -d --force-recreate app` (a `restart` does not re-read
   `.env`; `sudo sh ops/doctor.sh` warns when the running value differs).
4. Enable **Redirect HTTP to HTTPS** (only possible from an HTTPS page). When
   everything works, **HSTS** can be enabled as well.

The certificate is stored in the database (private key encrypted with
`APP_SECRET_KEY`) and each node hands it to its own HAProxy within about
10 seconds. A node that starts later receives it the same way.

The redirect keeps the name typed by the visitor when the portal knows it (the
name of `APP_BASE_URL`, the virtual IP, a node address); any other name is sent
to the name of `APP_BASE_URL`. Without `APP_BASE_URL`, an unknown name is not
redirected.

If the redirect locks you out: `sudo sh ops/admin.sh https-redirect off` on any node.
Browsers that received HSTS keep requiring HTTPS: repair the certificate.

When it is about to expire, see [Renewal and reminders](#renewal-and-reminders).

## With a certificate from your internal authority (CSR)

For a company with its own certification authority (Windows AD CS, EJBCA,
openssl…) whose root certificate is already trusted by its computers. The portal
makes the private key and a **certificate request** (CSR): only the request
leaves the portal, never the key. If your authority speaks ACME (step-ca…), the
[automatic certificate](#internal-authority-zerossl-eab) is simpler: it renews
itself.

1. **HTTPS / Certificate** screen, card **Certificate from your internal
   authority (CSR)**: **Create a request**.
2. Enter **every name or address typed in the browser** to open the portal:
   `portal.company.local`, `portal`, the virtual IP… **Options** holds the
   organisation, the city, the country and the type of key, for the authorities
   that require them.
3. **Download the request (.csr)** and send it to your authority, for a **web
   server** certificate. With Windows AD CS: web page
   `https://<authority>/certsrv` → **Request a certificate** → **advanced
   certificate request**, paste the content of the file and choose the template
   **Web Server**; or, on a Windows machine:
   `certreq -submit -attrib "CertificateTemplate:WebServer" portal.csr`.
4. Upload the certificate you received: `.cer`, `.crt`, `.pem` or `.p7b`. Prefer the
   file with the whole chain (**Download certificate chain** in AD CS, `.p7b`), or
   add the intermediate certificates in the second field.

The current certificate keeps working until step 4, and the page can be closed
in between: the request waits in the portal, on every node. A new request
replaces the one that was waiting: a certificate made from the former one can no
longer be installed.

If the authority leaves out some of the names, the portal says which ones:
browsers show a warning at these addresses. The names are in the request as
*subject alternative names* (SAN); the authority must accept them.

### Renewal and reminders

A certificate from an internal authority, or uploaded by hand, does not renew
itself. The portal announces its end 30, 14, 7, 3 and 1 day(s) before (from 14
days or less for a certificate made for less than two months): a banner on every
administration screen, and an event in the audit log and in **Syslog** when it is
enabled (`tls.cert_reminder`, then `tls.cert_expired`).

**Prepare the renewal**, under the current certificate, makes a new request with
the same names, organisation and type of key. Continue at step 3.

## Automatic certificate (Let's Encrypt or another ACME authority)

The portal obtains a certificate that browsers trust from a certification
authority speaking ACME (Let's Encrypt by default), installs it on every node and
renews it. You prove that the domain is yours with a **DNS record** at your
domain host (ACME `dns-01` challenge), in one of two ways:

- **you create it** (default): the portal gets **no access to your DNS**, and
  shows the record to create at each renewal;
- **the portal creates it** through the API of your domain host (OVHcloud,
  Cloudflare, Gandi, IONOS): renewal is fully automatic, but the portal keeps a
  key that can change your DNS records (see
  [Records created by the portal](#records-created-by-the-portal)).

Either way, the portal does **not** have to be reachable from the Internet: no
port to open. It only needs to reach the authority (and the domain host API)
over HTTPS (outgoing).

### Before you start

- **The name must be a public domain** you own, for example `portal.example.com`,
  even if the portal is internal. Names such as `portal.local` or `intranet.lan`
  and IP addresses cannot be used with a public authority.
- **The name becomes public.** Every certificate from a public authority is
  published in the Certificate Transparency logs: anyone can learn that
  `portal.example.com` exists (not reach it). If that matters, use your internal
  authority (see below) or upload your own certificate.
- If the domain has a **CAA** record, it must allow the chosen authority
  (`letsencrypt.org` for Let's Encrypt).
- Try first with **Let's Encrypt (test)**: no limits, but browsers do not trust its
  certificates. Then switch to **Let's Encrypt**, which limits failed attempts
  (5 per name per hour).

### Getting the first certificate

1. **HTTPS / Certificate** screen, card **Automatic certificate**: choose the
   authority, check the names (the name of `APP_BASE_URL` is proposed, wildcards
   such as `*.example.com` are possible), then **Save**.
2. Click **Request the certificate**. The portal shows one TXT record per name, for
   example:

   | Name | Type | Value |
   |------|------|-------|
   | `_acme-challenge.portal.example.com` | TXT | `gfj9Xq…Rg85nM` |

3. Create it at your domain host, then click **Check**. The portal first looks for
   the record itself. If your network uses an internal DNS that differs from the
   public one, it may never see it: click **Ask the authority anyway**.
4. The authority checks the record from the Internet and delivers the certificate.
   HAProxy uses it on every node within about 10 seconds, without a restart.
   A browser that still has a connection open may show the previous certificate
   for a short while (Firefox keeps connections longer than Chrome): reload, or
   close and reopen the browser.

The values are valid for about 7 days (the date is shown). After that, the
portal asks for new values: create the new record instead.

### Renewal

When a third of the certificate's lifetime is left (30 days for a 90-day
Let's Encrypt certificate), one node asks for a new certificate. The authority
usually wants **new values**, so an administrator must create the new record:

- a banner is shown on every administration screen, and on the **System** screen;
- an event goes to the audit log, and to **Syslog** when it is enabled
  (`tls.acme_action_required`, then `tls.acme_reminder` 14, 7, 3 and 1 day(s)
  before expiry, `tls.acme_expired`): a monitoring tool can alert on them;
- `sudo sh ops/doctor.sh` shows ✘ until it is done.

The portal checks every hour: as soon as it sees the new record, it gets the
certificate without a click. Until then, the current certificate stays in place.
You can delete the older `_acme-challenge` records.

Uploading a certificate, or going back to the self-signed one, stops the
automatic renewal. **Turn off the automatic certificate** does the same and keeps the
current certificate.

### Records created by the portal

In the settings, **DNS records**: choose **The portal creates them through my
domain host**, pick the host and paste the key. **Test the connection** creates a
test record (`_acme-challenge.<name>`, value `crispy-portal-test-…`) for each
name, then deletes it: it proves both the access and the right to write. Then
**Save**, and **Request the certificate**.

Create a key **limited to the DNS records of the domain**: it is stored
encrypted with `APP_SECRET_KEY`, but whoever has it can change those records.

Tested for real with IONOS (on a 3-node cluster, with Let's Encrypt); OVHcloud,
Cloudflare and Gandi are tested against imitations of their APIs. A report on
one of them is welcome (see [Contributing](../CONTRIBUTING.md)).

| Host | Key to create |
|------|---------------|
| OVHcloud | At `https://eu.api.ovh.com/createToken/` (Canada: `ca.api.ovh.com`, United States: `api.us.ovhcloud.com`), rights `GET /domain/zone`, `POST /domain/zone/<domain>/record`, `POST /domain/zone/<domain>/refresh`, `DELETE /domain/zone/<domain>/record/*`. Give the application key, the application secret and the consumer key. |
| Cloudflare | **My Profile → API Tokens → Create Token**, template **Edit zone DNS**, limited to the zone. |
| Gandi | **Organizations → Personal Access Tokens**, limited to the domain, with only **Manage domain technical configurations**. Gandi tokens expire: renew it before (the portal then falls back to records by hand). |
| IONOS | `developer.hosting.ionos.com` → **API Keys** → **Create**: copy the **public prefix** and the **secret** (shown once) into their two fields. The portal joins them as IONOS expects (`prefix.secret`). |

What happens:

1. On each request (renewal included), the portal creates the records, then
   checks every minute. As soon as it sees them, it asks the authority, installs
   the certificate and **deletes the records** it created. If its own DNS never
   sees them (internal DNS), it asks the authority anyway after 15 minutes.
2. If the host refuses or does not answer, the portal **shows the records to
   create by hand**, with the usual reminders (banner, audit log, Syslog), and
   tries the host again every 6 hours, **4 attempts at most**. Then it stops
   trying: fix the connection and click **New request**, or create the records
   by hand. Audit events: `tls.acme_dns_published`, `tls.acme_dns_failed`,
   `tls.acme_dns_gave_up`, `tls.acme_dns_test`.
3. Going back to **I create them myself** erases the key.

**Moving the domain to another host** (for example to Cloudflare, for a
website): the key of the former host no longer works. Choose the new host in the
settings and paste its key **before the next renewal**; the expiry date of the
certificate is shown on the card.

The node needs outgoing HTTPS to the host API: `eu.api.ovh.com` (or the other
region), `api.cloudflare.com`, `api.gandi.net`, `api.hosting.ionos.com`. All
the flows of the portal: [Network flows](network.md).

### Internal authority, ZeroSSL (EAB)

Choose **Other ACME authority** and give its directory address (for step-ca,
`https://<ca>/acme/<provisioner>/directory`):

- **Authority certificate**: when the ACME server itself uses a certificate from
  an internal authority, paste that authority's root certificate (PEM);
- **EAB key identifier** and **EAB HMAC key**: given by authorities that link the request to
  your account with them (ZeroSSL, commercial authorities). The key is stored
  encrypted with `APP_SECRET_KEY`.

## HTTPS published on another port

When port 443 of the public address already serves another application, forward
another port to port 443 of the portal (for example 8443 → `<VIP_IP>:443`), then:

- set **Public HTTPS port** to that port in the HTTPS screen, from a page opened on
  `https://<name>:8443/admin`, before enabling the redirect;
- include the port in `APP_BASE_URL` (`https://<name>:8443`), then recreate the
  container on every node (`sudo docker compose up -d --force-recreate app`), and
  declare the callback URLs with the port on the identity provider. Without the
  port, SSO sends the browser back to port 443. The HTTP → HTTPS redirect is a
  separate setting (**Public HTTPS port**). It answers on port 80 of the portal:
  it only works for visitors if port 80 is forwarded too (for example
  8080 → `<VIP_IP>:80`, then `http://<name>:8080/` leads to
  `https://<name>:8443/`);
- if the other application sends **HSTS** for the same name (or a parent domain
  does), browsers apply it to every port: the portal then needs a certificate
  they trust, or another name.

## Behind a reverse proxy (NGINX, Traefik, F5…)

Point the proxy to `<VIP_IP>:80` (or `<IP>:80` in standalone mode). It must send
the header `X-Forwarded-Proto: https`: session cookies are then marked secure.
Set `APP_BASE_URL` to the public `https://` address. The certificate and HSTS are
managed on the proxy; nothing to upload in the portal.

**Visitors' addresses.** Without more, the portal sees every visitor with the
address of the proxy: the sign-in limits then count all visitors together, and
the audit log shows the proxy. To see the real addresses, the proxy must add
the visitor's address to `X-Forwarded-For` (NGINX: `proxy_set_header
X-Forwarded-For $proxy_add_x_forwarded_for;`, which Traefik and most load
balancers do by default), and the portal must know the proxy. In `.env`, on
every node:

```bash
TRUSTED_PROXIES=10.0.0.5          # the proxy's address; several: 10.0.0.5,10.0.0.6 or a network: 10.0.0.0/29
```

then `sudo docker compose up -d app`. The portal believes `X-Forwarded-For`
only from these addresses, and only the entry the proxy added: a visitor cannot
choose the address the portal sees by sending that header. The address
lists of the [API tokens](api.md#security) keep comparing the address the
portal's HAProxy saw, that is the proxy's.

## Problems

| Symptom | What to do |
|---------|------------|
| CSR: "This certificate does not answer the request" | The file is the certificate of the authority, or answers an earlier request. Take the certificate of the portal, or create a new request and have it signed. |
| Certificate from the internal authority installed, but browsers still show a warning | The computer does not trust the root certificate of the authority (deploy it, by group policy for example), a name is missing from the certificate, or the intermediate certificates were not uploaded. |
| Browser blocks the page with an HSTS error, no way to continue | HSTS applies to a name on **every port**: another application on that name (or the parent domain) enabled it. Install a certificate the browser trusts for that name, or use another name. |
| SSO sends the browser back to the old name or to port 443 | `APP_BASE_URL` must hold the exact public address, port included, and the container must be recreated (see above). |
| Everyone is locked out after enabling the redirect | `sudo sh ops/admin.sh https-redirect off` on any node. |
| Automatic certificate: "No TXT record found", or "Incorrect TXT record" | The record is missing, has a typo, or has not reached the public DNS yet. Check with `dig TXT _acme-challenge.<name> @1.1.1.1`, then **Request the certificate** again (the values change). |
| Automatic certificate: "Cannot resolve" or timeout | The node cannot reach the authority over HTTPS: allow outgoing HTTPS to it (for Let's Encrypt, `acme-v02.api.letsencrypt.org`). An outgoing proxy is not supported yet. |
| Nothing answers, and the name resolves to another address than the portal's (Cloudflare: error 522) | The name goes through a proxy of the DNS host. At Cloudflare, an orange cloud: in **DNS → Records**, set the record of the portal's name to **DNS only**. Remove any `AAAA` record that does not lead to the portal. |
| `http://` address does not answer, while `https://` works | Port 80 of the portal is not reachable: forward it too (firewall, DNAT), as for port 443. |
| Automatic certificate installed, but one browser still shows the old certificate or an error | It reuses a connection opened before the change: reload the page, or close and reopen the browser. |
| Automatic certificate: "refused the record … (HTTP 401/403)" | The key of the domain host is wrong, expired or lacks a right: create a new one (see [Records created by the portal](#records-created-by-the-portal)), **Test the connection**, **Save**, then **New request**. |
| Automatic certificate: "No DNS zone of this account contains …" | The key does not give access to the domain of that name: check that the domain is at that host and that the key covers it. |
| Automatic certificate: "rate limit" | Too many failed attempts at Let's Encrypt: wait the time given in the message, and use **Let's Encrypt (test)** to try. |

More in [Troubleshooting](troubleshooting.md).
