# Security policy

Crispy Portal controls who signs in to an organisation's internal tools: we take
security reports seriously and thank everyone who reports a problem responsibly.

## Supported versions

Security fixes are made on the **latest released version** only (see the
[Releases](https://github.com/blade-creator/crispy-portal/releases) page and the
[CHANGELOG](CHANGELOG.md)). Please update to it before reporting, and check that
the problem is still there.

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a security
problem.**

Use GitHub's private reporting instead:

1. Open the **Security** tab of this repository.
2. Click **Report a vulnerability**.
3. Describe the problem. Only the maintainer and you can see the report.

Please include:

- the version of Crispy Portal (shown in the **System** screen) and the
  deployment mode (one node or three);
- what an attacker can do, and what they need first (an account, network
  access, a specific configuration…);
- the steps to reproduce it, as short as possible;
- any log line or request that shows it (remove your own secrets and addresses).

## What happens next

Crispy Portal is maintained by one person, on their own time. The aim is to:

- acknowledge the report within **7 days**;
- tell you within **30 days** whether the problem is confirmed and how it will
  be fixed;
- publish the fix in a new version, then a security advisory that credits you
  (unless you prefer not to be named). A CVE identifier is requested when it is
  relevant.

Please give us a reasonable time to release the fix before you disclose the
problem publicly. We will keep you informed and agree on a date with you.

## Scope

In scope: the code of this repository — the application, the `ops/` scripts, the
`ha/` configuration and the Docker images it builds.

Out of scope:

- vulnerabilities of the identity provider (Keycloak, Entra ID…), of PostgreSQL,
  Patroni, etcd, HAProxy or Docker themselves: report them to their projects
  (we will update as soon as a fix is published);
- an installation whose documented security settings were disabled (for example
  SAML assertion signing turned off, or the cluster ports opened to everyone);
- denial of service by sheer volume of traffic, and social engineering.

## For administrators

Hardening advice is in the documentation: [HTTPS](docs/https.md), the cluster
[firewall](docs/install-cluster.md#firewall-for-the-cluster-ports), the
[local accounts](docs/administration.md#local-accounts), the
[API tokens](docs/api.md#security) and
[security alerts (CVE)](docs/updating.md#security-alerts-cve).
