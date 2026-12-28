# ADR-0030: A self-hosted install is one image and one settings file

## Status

Proposed (2026-12-28). If accepted, it amends [ADR-0017](0017-deployment-configured-by-environment.md) §4 (the dark logo becomes optional) and [ADR-0018](0018-every-setting-validated-and-database-tls.md) §1 (on a self-hosted instance `SITE_ADMIN_IDS`, `OAUTH_SCOPES`, `OAUTH_REDIRECT_URI` and the OAuth client settings are no longer always required). The hosted service is unchanged.

## Context

Since ADR-0017 nobody edits source to configure an instance. Installing one was still not a step an IT department could take on its own:

- **There was no image to hand over.** The customer cloned the repository and built it.
- **The first administrator had to be named by OAuth `sub`,** an opaque id nobody knows until that person has signed in, which needs a running instance, which would not start without the id.
- **An identity provider was mandatory,** so there was no way to try Retrograde, or run it in a business with no single sign-on, without first installing Keycloak.
- **It could not be opened at `http://localhost`** in every browser: the session cookie is `Secure`, and Safari drops those over plain HTTP.
- **The image did not pass a security scan.** Trivy reported 187 findings, 3 of them critical, most in npm and Alpine tools the server never runs.
- **Two copies started together on an empty database** raced to create the schema, and the losers exited.

## Decision

### 1. Built-in accounts when there is no identity provider

On a self-hosted instance with no `OAUTH_*` provider setting, `ADMIN_EMAIL` and `ADMIN_PASSWORD` turn on accounts Retrograde keeps itself. Both ways configured at once refuses to boot, and so does neither.

- The administrator adds people on the admin dashboard. Each gets a temporary password, shown once, that only opens the page that replaces it. There is no email and no self-registration.
- Passwords are scrypt hashes from Node's own crypto, in a `local_accounts` table only a self-hosted database has. The user row is an ordinary `users` row, so nothing else in the product knows the difference.
- An attempt is counted before the password is checked, in one statement. Five wrong ones lock the account for five minutes, on every copy.
- The session carries the account's `session_version`. Changing or resetting a password, or removing someone, ends their sessions at the next request. An identity provider's sessions still last 30 days, as before.
- `ADMIN_PASSWORD` is applied when it is new or has changed since it was last applied. So a password the administrator changed in the app survives restarts, and changing the variable is the way back in.

### 2. `ADMIN_EMAIL` names the first administrator in both modes

With an identity provider, whoever signs in with that address, **only if the provider says it is verified**. Several let people type any address into their profile. When an address matches but is not marked verified, the log prints the `SITE_ADMIN_IDS` line to add. `SITE_ADMIN_IDS` still works, and is the only way on the hosted service.

### 3. `APP_URL` says where the instance is

It fills in the OAuth callback, and it is the address forms are accepted from. React Router compares a form's origin with the request's, and behind an HTTPS proxy those never match, so `deploy/server_build.ts` allows the instance's own address by name. `npm start` serves that module too; without `APP_URL` the address comes from `OAUTH_REDIRECT_URI`. It must be `https://`, except for `localhost`, where the session cookie then drops `Secure`.

### 4. The image holds Node, its libraries and the app

No npm, shell or package manager. It runs as a numbered non-root user on a read-only filesystem and declares `SELF_HOSTED=true`. The Dockerfile is only for self-hosting: Vercel never reads it.

### 5. Customers get a file, not a registry

`npm run docker:bundle` makes one archive with the image, `compose.yaml`, the install guide, a bill of materials and a scan report. That works for a network with no internet access, which is where Retrograde came from. Publishing to a registry can be added without changing any of this.

### 6. Copies take turns building the schema

A self-hosted instance takes a Postgres advisory lock for the schema transaction. The hosted service does not, so its cold starts are untouched.

### 7. Amazon RDS is trusted without setup

RDS signs its certificates with authorities that only Amazon uses, so a verified connection fails until a certificate file is supplied, and a container on Fargate has no simple way to be given a file. A self-hosted instance carries Amazon's public certificates (`deploy/rds-ca.pem`, GovCloud included) and uses them only when the database host ends in `.rds.amazonaws.com` and the operator has named no authority. RDS Proxy is left alone: it has an ordinary public certificate. `deploy/ecs-task-definition.json` is a starting point for ECS, and `npm run docker:check` runs the image the way it says.

## Consequences

**Positive**
- A trial is two commands and needs no database, certificate or identity provider of its own.
- `npm run docker:check` proves the install guide against real containers.

**Negative / load-bearing**
- **Retrograde now stores passwords** on instances that choose this. That is code to keep right, where before there was none.
- Built-in accounts and an identity provider's accounts are separate people. Switching an instance over later does not carry boards across.
- Removing someone revokes their personal crew's API key, but not keys on named crews they own.
- There is one administrator of people, the `ADMIN_EMAIL` account. Granted admins see metrics only.
- `deploy/rds-ca.pem` has to be refreshed when Amazon adds a Region or an authority. Until then, a database there needs `sslrootcert`.
- With no shell in the image, `docker exec … sh` does not work.

## Alternatives Considered

1. **Bundle Keycloak for customers without single sign-on.** No password code in Retrograde, but a second, larger service to run, upgrade, put behind HTTPS and scan.
2. **Make whoever signs in first the administrator.** Rejected: on a network it is a race anyone can win.
3. **Allow an unencrypted database connection on a private network.** Rejected: ADR-0018 decided it. The bundled database makes its own certificate instead.
4. **A minimal third-party base image.** Not adopted: removing packages from the official Node image gets the same scan result with no new supplier.
5. **`NODE_EXTRA_CA_CERTS` in the image for the RDS certificates.** One line, but it would trust Amazon's database authorities for the identity provider too, and take the variable away from operators who need it for their own.

## References

- `app/server/db_config.ts`, `app/server/rds_trust.ts`, `app/server/local_accounts.ts`, `app/server/local_accounts_schema.ts`, `app/server/site_admin.ts`, `app/routes/auth/sign-in.tsx`, `app/routes/auth/change-password.tsx`, `app/routes/app/admin.accounts.ts`, `Dockerfile`, `deploy/`.
- `docs/spec/0001-action-registry.md`: AUTH-005, AUTH-006, ADMIN-006 to ADMIN-008.
