# Installing Retrograde

Retrograde runs as one container next to a PostgreSQL database. Every setting is an environment variable. Nothing is built, and no file inside the image is edited.

You need Docker with Compose 2.30 or later (`docker compose version`).

## 1. Load the image

```bash
tar -xzf retrograde-*.tar.gz && cd retrograde-*/
docker load -i retrograde-*.image.tar
```

The image never contacts another server, so this also works on a machine with no internet access. `SHA256SUMS` lets you confirm the files arrived intact: `sha256sum -c SHA256SUMS`, or `shasum -a 256 -c SHA256SUMS` on a Mac.

## 2. Try it

Use the version you loaded in place of `2.1.0`, and your own email address:

```bash
docker run --rm retrograde:2.1.0 init you@example.com > .env
docker compose up -d --wait
```

`init` writes `.env` with every password and secret generated. Open <http://localhost:3000> and sign in with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` from that file.

This starts its own PostgreSQL, so on a machine without internet access also load the `postgres:17` image first, or go straight to your own database below.

## 3. Make it yours

Edit `.env`, then run `docker compose up -d` again. Write plain `NAME=value` lines without quotes.

### Your database

Delete `COMPOSE_PROFILES` and `POSTGRES_PASSWORD`, and point `DATABASE_URL` at your server:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
```

- Give it an empty database (PostgreSQL 13 or later) and a login that owns it. Retrograde creates and upgrades its own tables when it starts.
- The connection always uses TLS and the server's certificate is checked. If your company signs its own certificates, put the authority's certificate in `certs/` and add `?sslrootcert=/certs/your-ca.pem` to the URL. `?sslmode=no-verify` encrypts without checking.
- Percent-encode special characters in the password, for example `%40` for `@`.

### Your address

Set `APP_URL` to what people type, such as `https://retro.example.com`, and put your HTTPS proxy in front of port 3000. Plain `http://` is accepted only for `localhost`, because passwords would otherwise cross the network unencrypted.

- `APP_URL` must be exactly what the browser shows, including any port. A form sent from another address is refused, as protection against forged requests.
- The port is open only to the same machine. If the proxy runs elsewhere, set `BIND_ADDRESS=0.0.0.0`.
- `PORT` changes the port. `GET /healthcheck` answers 200 for a load balancer.

### Your logo

Put the image in the `branding` folder and set:

```
SITE_LOGO_LIGHT_URL=/branding/logo.svg
SITE_LOGO_ALT=Your Company
```

Add `SITE_LOGO_DARK_URL` if you have a version for dark backgrounds.

### Your people

**Without single sign-on.** The first administrator adds people under **Admin → People**. Each gets a temporary password to pass on, and chooses their own when they sign in. Retrograde sends no email.

If the administrator is locked out, change `ADMIN_PASSWORD` in `.env` and run `docker compose up -d`.

**With single sign-on.** Delete `ADMIN_PASSWORD`, keep `ADMIN_EMAIL`, and register Retrograde with your identity provider (Entra ID, Okta, Keycloak and so on) as a confidential web client with the redirect address `APP_URL` + `/auth/callback`. The three addresses are in your provider's `/.well-known/openid-configuration`:

```
OAUTH_CLIENT_ID=
OAUTH_CLIENT_SECRET=
OAUTH_AUTHORIZATION_URL=
OAUTH_TOKEN_URL=
OAUTH_USERINFO_URL=
```

`ADMIN_EMAIL` becomes the administrator when they sign in, if your provider says the address is verified. Some, Entra ID among them, never say. Then `docker compose logs retrograde` prints the `SITE_ADMIN_IDS` line to add.

Choose before people start using it. Accounts do not carry over between the two, and you should replace `SESSION_SECRET` when you switch, to sign out old sessions.

## 4. If it does not start

`docker compose logs retrograde` ends with a line beginning `FATAL:` that names the setting to fix.

| Message | What to do |
|---|---|
| `could not connect to the database` | Check the host, the password, and that the server accepts TLS with a certificate this container trusts. |
| `no way to sign in` | Set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, or the `OAUTH_…` settings. |
| `APP_URL must use https://` | Only `localhost` may use `http://`. |

## 5. Security review

- `vulnerabilities.txt` is the scan made when the bundle was built. To scan it yourself: `trivy image --input retrograde-*.image.tar`, or load the image and point your own scanner at it.
- `sbom.cdx.json` lists every component, in CycloneDX format.
- The image holds Node.js, the C libraries it needs and the application. It has no shell and no package manager, so `docker exec … sh` does not work. Scanners tend not to recognise the Node.js program itself; its version is in `docker run --rm --entrypoint node retrograde:2.1.0 --version`.
- It runs as user 1000 with a read-only filesystem, no Linux capabilities and no outbound connections except to your database and, with single sign-on, your identity provider.
- Passwords are stored as scrypt hashes. Five wrong tries lock an account for five minutes.

## 6. Running it for real

- **Backups:** everything is in the database. With the bundled one: `docker compose exec database pg_dump -U retrograde retrograde > backup.sql`.
- **Upgrades:** back up, load the new image, change `RETROGRADE_VERSION` in `.env`, and run `docker compose up -d`.
- **More than one copy:** any number can share one database and the same `.env`, behind a load balancer. Sessions work on all of them.
- **Kubernetes or plain Docker:** `docker run --env-file .env -p 3000:3000 -v ./branding:/branding:ro retrograde:2.1.0` is all Compose does, once `DATABASE_URL` is your own.
