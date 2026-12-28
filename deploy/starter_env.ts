// deploy/starter_env.ts
// Writes a first .env for compose.yaml, with every secret generated. Printed by
// `docker run --rm retrograde init you@example.com`.
import { randomBytes } from "node:crypto";

// Letters and digits only: safe unquoted in .env, in a URL and in a shell.
function secret(length: number): string {
  let out = "";
  while (out.length < length) out += randomBytes(length).toString("base64").replace(/[^a-zA-Z0-9]/g, "");
  return out.slice(0, length);
}

export function starterEnv({ adminEmail, version }: { adminEmail: string; version: string }): string {
  const databasePassword = secret(32);
  return `# Retrograde settings. INSTALL.md explains each one.
# Write NAME=value with no quotes. Keep this file private: it holds passwords.
RETROGRADE_VERSION=${version}

# The address people open. Use https:// anywhere but your own machine.
APP_URL=http://localhost:3000

# The first administrator. Sign in with these, then add everyone else on the
# admin dashboard. Delete ADMIN_PASSWORD to use single sign-on instead.
ADMIN_EMAIL=${adminEmail}
ADMIN_PASSWORD=${secret(20)}

# Signs people's sessions. Changing it signs everyone out.
SESSION_SECRET=${secret(48)}

# The database that comes with compose.yaml, for trying Retrograde out. To use
# your own, delete COMPOSE_PROFILES and POSTGRES_PASSWORD and change DATABASE_URL.
COMPOSE_PROFILES=bundled-database
POSTGRES_PASSWORD=${databasePassword}
DATABASE_URL=postgresql://retrograde:${databasePassword}@database:5432/retrograde?sslrootcert=/database-tls/server.crt

# Your logo: put the file in the branding folder and uncomment these.
#SITE_LOGO_LIGHT_URL=/branding/logo.svg
#SITE_LOGO_ALT=Your Company

# Single sign-on through your own identity provider.
#OAUTH_CLIENT_ID=
#OAUTH_CLIENT_SECRET=
#OAUTH_AUTHORIZATION_URL=
#OAUTH_TOKEN_URL=
#OAUTH_USERINFO_URL=
`;
}
