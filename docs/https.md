# HTTPS

HAProxy listens on **80** and **443** on every node. At installation, port 443
uses a **self-signed** certificate (browsers show a warning). The screen used in
the web interface is described in
[Administration — HTTPS / Certificate](administration.md#https--certificate).

## Contents

- [With your own certificate (no reverse proxy)](#with-your-own-certificate-no-reverse-proxy)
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
   `.env`; `sh ops/doctor.sh` warns when the running value differs).
4. Enable **Redirect HTTP to HTTPS** (only possible from an HTTPS page). When
   everything works, **HSTS** can be enabled as well.

The certificate is stored in the database (private key encrypted with
`APP_SECRET_KEY`) and each node hands it to its own HAProxy within about
10 seconds. A node that starts later receives it the same way.

The redirect keeps the name typed by the visitor when the portal knows it (the
name of `APP_BASE_URL`, the virtual IP, a node address); any other name is sent
to the name of `APP_BASE_URL`. Without `APP_BASE_URL`, an unknown name is not
redirected.

If the redirect locks you out: `ops/admin.sh https-redirect off` on any node.
Browsers that received HSTS keep requiring HTTPS: repair the certificate.

## HTTPS published on another port

When port 443 of the public address already serves another application, forward
another port to port 443 of the portal (for example 8443 → `<VIP_IP>:443`), then:

- set **Public HTTPS port** to that port in the HTTPS screen, from a page opened on
  `https://<name>:8443/admin`, before enabling the redirect;
- include the port in `APP_BASE_URL` (`https://<name>:8443`), then recreate the
  container on every node (`sudo docker compose up -d --force-recreate app`), and
  declare the callback URLs with the port on the identity provider. Without the
  port, SSO sends the browser back to port 443. The HTTP → HTTPS redirect is a
  separate setting (**Public HTTPS port**);
- if the other application sends **HSTS** for the same name (or a parent domain
  does), browsers apply it to every port: the portal then needs a certificate
  they trust, or another name.

## Behind a reverse proxy (NGINX, Traefik, F5…)

Point the proxy to `<VIP_IP>:80` (or `<IP>:80` in standalone mode). It must send
the header `X-Forwarded-Proto: https`: session cookies are then marked secure.
Set `APP_BASE_URL` to the public `https://` address. The certificate and HSTS are
managed on the proxy; nothing to upload in the portal.

## Problems

| Symptom | What to do |
|---------|------------|
| Browser blocks the page with an HSTS error, no way to continue | HSTS applies to a name on **every port**: another application on that name (or the parent domain) enabled it. Install a certificate the browser trusts for that name, or use another name. |
| SSO sends the browser back to the old name or to port 443 | `APP_BASE_URL` must hold the exact public address, port included, and the container must be recreated (see above). |
| Everyone is locked out after enabling the redirect | `ops/admin.sh https-redirect off` on any node. |

More in [Troubleshooting](troubleshooting.md).
