// app/server/db_config.ts
// Every environment variable the app reads is read and validated here, once,
// when the server starts (CLAUDE.md rule 5, ADR-0018). A required variable
// that is missing, or any variable set to something malformed, exits the
// process with a FATAL message naming it — in every environment.
import { Pool } from "pg";
import { trustAmazonRds } from "./rds_trust";

function fatal(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) fatal(`missing required environment variable ${name}`);
  return value;
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function requireUrlEnv(name: string): string {
  const value = requireEnv(name);
  if (!isHttpUrl(value)) fatal(`${name} must be an http(s) URL (got "${value}")`);
  return value;
}

// A strict boolean env var: unset, empty, or "false" is false and "true" is
// true. Any other value refuses to boot, so a typo can never silently pick a
// behavior the operator did not ask for.
function parseBooleanEnv(name: string): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "" || raw === "false") return false;
  if (raw === "true") return true;
  fatal(`${name} must be "true" or "false" (got "${raw}")`);
}

// Set by the tooling: `npm run dev` is development, `npm start` defaults to
// production, and the test runner sets test.
const NODE_ENVS = ["development", "production", "test"];

function parseNodeEnv(): string {
  const raw = process.env.NODE_ENV;
  if (raw && NODE_ENVS.includes(raw)) return raw;
  fatal(`NODE_ENV must be one of ${NODE_ENVS.join(", ")} (got ${raw === undefined ? "nothing" : `"${raw}"`})`);
}

export const nodeEnv = parseNodeEnv();
export const isProduction = nodeEnv === "production";

// Deployment mode (ADR-0016). Unset or "false" is the hosted service, where
// the paid tier is bought through Stripe. "true" is a self-hosted instance,
// licensed outside Stripe: every account is tier 3, billing does not exist,
// and the dashboard is home with no marketing site (ADR-0017).
export const selfHosted = parseBooleanEnv("SELF_HOSTED");

// Database: DATABASE_URL, or all four PG_* variables — never both, never part.
const PG_PART_VARS = ["PG_HOST", "PG_USER", "PG_PASSWORD", "PG_SCHEMA"];

function databaseConnectionString(): string {
  const url = process.env.DATABASE_URL;
  const setParts = PG_PART_VARS.filter((name) => process.env[name]);
  if (url && setParts.length > 0) {
    fatal(`set DATABASE_URL or the PG_* variables, not both (DATABASE_URL and ${setParts.join(", ")} are set)`);
  }
  if (url) {
    let protocol = "";
    try {
      protocol = new URL(url).protocol;
    } catch {
      // not a URL; reported below without echoing a value that may hold a password
    }
    if (protocol !== "postgres:" && protocol !== "postgresql:") {
      fatal("DATABASE_URL must be a postgres:// or postgresql:// URL");
    }
    return url;
  }
  const missing = PG_PART_VARS.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    fatal(`missing database configuration: set DATABASE_URL, or all of ${PG_PART_VARS.join(", ")} (missing ${missing.join(", ")})`);
  }
  const [host, user, password, database] = PG_PART_VARS.map((name) => process.env[name] ?? "");
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}/${database}`;
}

// The hosted service is not on RDS, and its connection string stays as given.
const connectionString = selfHosted ? trustAmazonRds(databaseConnectionString()) : databaseConnectionString();

// TLS to the database everywhere except local development, with the server's
// certificate verified (ADR-0018). pg applies SSL parameters from the
// connection string over the pool's ssl option, so a URL that turns SSL off
// would silently win — refuse it wherever TLS is required.
const databaseTlsRequired = nodeEnv !== "development";

if (databaseTlsRequired) {
  const params = new URL(connectionString).searchParams;
  if (params.get("sslmode") === "disable") {
    fatal(`DATABASE_URL sets sslmode=disable, but the database connection must use TLS when NODE_ENV is ${nodeEnv}`);
  }
  const ssl = params.get("ssl");
  if (ssl === "0" || ssl === "false") {
    fatal(`DATABASE_URL sets ssl=${ssl}, but the database connection must use TLS when NODE_ENV is ${nodeEnv}`);
  }
}

function describeConnection(url: string): string {
  const { hostname, port, pathname, searchParams } = new URL(url);
  const params = [...searchParams.keys()];
  return `${hostname}${port ? `:${port}` : ""}${pathname}${params.length > 0 ? ` (parameters: ${params.join(", ")})` : ""}`;
}

console.log(
  `connecting to database ${describeConnection(connectionString)}; NODE_ENV=${nodeEnv}; TLS ${databaseTlsRequired ? "required" : "not required (development)"}`
);

// The schema build's own connection. Only db_init.ts uses it: everything else
// goes through `pool`, which waits for that build. pg has no connect timeout by
// default, so one attempt against a waking Neon compute could hang until the
// function times out; bounded, db_init.ts retries it instead (ADR-0028).
export const schemaPool = new Pool({
  connectionString,
  ssl: databaseTlsRequired ? { rejectUnauthorized: true } : false,
  connectionTimeoutMillis: 5000,
});

// pg emits "error" on the pool when a connection sitting idle in it dies: Neon
// closes connections when a suspended compute sleeps, and a frozen Vercel
// function only notices on thaw. Unhandled, that event throws and kills the
// instance. The pool has already discarded the client and the next query opens
// a new connection, so log it and carry on.
schemaPool.on("error", (error) => {
  console.warn(`[db] idle connection dropped: ${error.message}`);
});

// Every query waits for the schema to be built (ADR-0024). The build runs once,
// starting when this module loads so a long-running server still exits at
// startup when the database is unreachable (ADR-0018). Vercel freezes a
// function once it responds, so a build left running in the background could
// stay uncommitted while requests queried tables that did not exist yet.
// db_init.ts is imported lazily because it imports this module.
//
// A build that rejects — the database was unreachable, not misconfigured — is
// forgotten, so the queries waiting on it fail and the next query starts a new
// one (ADR-0028). db_init.ts has already logged why.
let schemaReady: Promise<void> | undefined;

function ensureSchema(): Promise<void> {
  schemaReady ??= import("./db_init.js")
    .then(({ initializeDatabase }) => initializeDatabase())
    .catch((error: unknown) => {
      schemaReady = undefined;
      throw error;
    });
  return schemaReady;
}

// Nothing awaits the build started at load. Its rejection is handled here so
// Node does not exit on it; any query that waits on it still sees it.
ensureSchema().catch(() => {});

export const pool: Pick<Pool, "query" | "connect"> = {
  query: (async (...args: unknown[]) => {
    await ensureSchema();
    return (schemaPool.query as (...a: unknown[]) => unknown)(...args);
  }) as Pool["query"],
  connect: (async () => {
    await ensureSchema();
    return schemaPool.connect();
  }) as Pool["connect"],
};

// Signs the session cookie. Changing it signs everyone out.
export const sessionSecret = requireEnv("SESSION_SECRET");

// A self-hosted instance with Stripe configured is contradictory, and the
// likeliest way to get there is SELF_HOSTED set on the hosted deployment by
// mistake — which would hand every account the paid tier for free. Refuse.
const STRIPE_ENV_VARS = ["STRIPE_RESTRICTED_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_ID"];
if (selfHosted) {
  const setStripeVars = STRIPE_ENV_VARS.filter((name) => process.env[name]);
  if (setStripeVars.length > 0) {
    fatal(
      `SELF_HOSTED=true but ${setStripeVars.join(", ")} ${setStripeVars.length === 1 ? "is" : "are"} set. ` +
        "A self-hosted instance takes no payments: unset the Stripe variables, or unset SELF_HOSTED for the hosted service."
    );
  }
}

// The likeliest self-hosted misconfiguration is an upgrade without SELF_HOSTED,
// which lands here first. Name the switch, so the operator is not sent off to
// acquire Stripe keys an instance they license outside Stripe never needs.
function requireStripeEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    fatal(
      `missing required environment variable ${name} ` +
        "(required on the hosted service; set SELF_HOSTED=true for a self-hosted instance)"
    );
  }
  return value;
}

// Stripe (GAP-005 / ADR-0013): restricted API key, webhook signing secret,
// and the one recurring Price backing the paid tier. Required on the hosted
// service; null on a self-hosted instance, which has no billing (ADR-0016).
export const stripeRestrictedKey: string | null = selfHosted ? null : requireStripeEnv("STRIPE_RESTRICTED_KEY");
export const stripeWebhookSecret: string | null = selfHosted ? null : requireStripeEnv("STRIPE_WEBHOOK_SECRET");
export const stripePriceId: string | null = selfHosted ? null : requireStripeEnv("STRIPE_PRICE_ID");

// Shared secret for the scheduled cleanup (app/routes/api/cron.archive-stale.ts,
// ADR-0005), which Vercel's cron sends with every invocation. A self-hosted
// instance runs no scheduled cleanup (ADR-0020), so there it is refused like
// the Stripe variables rather than sitting set and unused.
if (selfHosted && process.env.CRON_SECRET) {
  fatal(
    "SELF_HOSTED=true but CRON_SECRET is set. A self-hosted instance runs no scheduled cleanup: " +
      "unset CRON_SECRET, or unset SELF_HOSTED for the hosted service."
  );
}

export const cronSecret: string | null = selfHosted ? null : requireEnv("CRON_SECRET");

// Settings that let an operator set up a self-hosted instance without an
// identity provider, or without knowing anyone's OAuth `sub` in advance
// (ADR-0030). The hosted service never reads them.

// The address people open, e.g. https://retro.example.com. Plain http is for
// trying Retrograde on your own machine: anywhere else it would send passwords
// and session cookies in the clear.
const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

function parseAppUrl(): string | null {
  const raw = process.env.APP_URL;
  if (!selfHosted || !raw) return null;
  if (!isHttpUrl(raw)) fatal(`APP_URL must be an http(s) URL (got "${raw}")`);
  const url = new URL(raw);
  if (url.pathname !== "/" || url.search || url.hash) {
    fatal(`APP_URL must be only the scheme and host, such as https://retro.example.com (got "${raw}")`);
  }
  if (url.protocol === "http:" && !LOCAL_HOSTNAMES.includes(url.hostname)) {
    fatal(`APP_URL must use https:// unless it is localhost (got "${raw}")`);
  }
  return url.origin;
}

export const appUrl = parseAppUrl();

// A browser drops a Secure cookie over plain HTTP, so it is off only in
// development and on a self-hosted instance opened at http://localhost.
export const sessionCookieSecure = isProduction && !appUrl?.startsWith("http:");

// The first administrator. With an identity provider, whoever signs in with
// this address, verified by the provider. With built-in accounts, the account
// created at startup.
function parseAdminEmail(): string | null {
  const raw = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!selfHosted || !raw) return null;
  if (!/^[^\s@,]+@[^\s@,]+$/.test(raw)) fatal(`ADMIN_EMAIL must be one email address (got "${raw}")`);
  return raw;
}

export const adminEmail = parseAdminEmail();

// How people sign in. An identity provider when any OAUTH_* endpoint or client
// setting is present; otherwise, on a self-hosted instance, accounts Retrograde
// keeps itself, which ADMIN_PASSWORD turns on (ADR-0030).
const OAUTH_PROVIDER_VARS = [
  "OAUTH_CLIENT_ID",
  "OAUTH_CLIENT_SECRET",
  "OAUTH_AUTHORIZATION_URL",
  "OAUTH_TOKEN_URL",
  "OAUTH_USERINFO_URL",
];
export const MIN_PASSWORD_LENGTH = 12;

function parsePasswordSignIn(): boolean {
  if (!selfHosted) return false;
  const providerVars = OAUTH_PROVIDER_VARS.filter((name) => process.env[name]);
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    if (providerVars.length > 0) return false;
    fatal(
      "no way to sign in: set ADMIN_EMAIL and ADMIN_PASSWORD for accounts Retrograde keeps itself, " +
        `or ${OAUTH_PROVIDER_VARS.join(", ")} for your own identity provider`
    );
  }
  if (providerVars.length > 0) {
    fatal(`ADMIN_PASSWORD is set, but so ${providerVars.length === 1 ? "is" : "are"} ${providerVars.join(", ")}. People sign in one way: unset ADMIN_PASSWORD to use your identity provider`);
  }
  if (!adminEmail) fatal("missing required environment variable ADMIN_EMAIL (the address ADMIN_PASSWORD signs in with)");
  if (!appUrl) fatal("missing required environment variable APP_URL (the address people open, such as https://retro.example.com or http://localhost:3000)");
  if (password.length < MIN_PASSWORD_LENGTH) fatal(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);
  return true;
}

export const passwordSignIn = parsePasswordSignIn();
export const adminPassword: string | null = passwordSignIn ? requireEnv("ADMIN_PASSWORD") : null;

// Site admins: the OAuth `sub` values (users.external_id) that always have the
// admin dashboard and can grant other admins. At least one is required, unless
// ADMIN_EMAIL already names the administrator.
function parseSiteAdminIds(): string[] {
  if (adminEmail && !process.env.SITE_ADMIN_IDS) return [];
  const ids = requireEnv("SITE_ADMIN_IDS")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.length === 0) fatal("SITE_ADMIN_IDS must list at least one OAuth sub");
  return ids;
}

export const siteAdminIds: string[] = parseSiteAdminIds();

// OAuth client (the identity provider's authorization code flow). Empty with
// built-in accounts, where the OAuth routes answer 404.
export const oauthClientId = passwordSignIn ? "" : requireEnv("OAUTH_CLIENT_ID");
export const oauthClientSecret = passwordSignIn ? "" : requireEnv("OAUTH_CLIENT_SECRET");
// The scopes every OpenID provider has, so a self-hosted instance need not say so.
export const oauthScopes = selfHosted ? process.env.OAUTH_SCOPES || "openid profile email" : requireEnv("OAUTH_SCOPES");
export const oauthAuthorizationUrl = passwordSignIn ? "" : requireUrlEnv("OAUTH_AUTHORIZATION_URL");
export const oauthTokenUrl = passwordSignIn ? "" : requireUrlEnv("OAUTH_TOKEN_URL");
export const oauthUserinfoUrl = passwordSignIn ? "" : requireUrlEnv("OAUTH_USERINFO_URL");

// OAuth redirect URI. An unnamed Vercel preview deployment gets a throwaway
// hostname, so its callback is built from VERCEL_URL — which must then be
// present, or sign-in callbacks would go to some other deployment. Everywhere
// else it is the stable OAUTH_REDIRECT_URI: local development, Vercel
// production, and any named Vercel environment such as staging, which keeps one
// domain and one registered callback. VERCEL_ENV reports "preview" for a named
// environment too, so VERCEL_TARGET_ENV — the environment's own name — is what
// tells them apart (ADR-0023).
function parseOauthRedirectUri(): string {
  if (passwordSignIn) return "";
  if (appUrl && !process.env.OAUTH_REDIRECT_URI) return `${appUrl}/auth/callback`;
  const target = process.env.VERCEL_TARGET_ENV ?? process.env.VERCEL_ENV;
  if (target === "preview") {
    const host = process.env.VERCEL_URL;
    if (!host) fatal("VERCEL_ENV is preview but VERCEL_URL is not set, so this deployment's OAuth callback URL is unknown");
    return `https://${host}/auth/callback`;
  }
  return requireUrlEnv("OAUTH_REDIRECT_URI");
}

export const oauthRedirectUri = parseOauthRedirectUri();

// The host people open this instance at. deploy/server_build.ts allows forms
// from it, which React Router would otherwise refuse behind an HTTPS proxy.
export const actionOrigins: string[] = [new URL(appUrl ?? oauthRedirectUri).host];

// PORT is read by react-router-serve, which falls back to port 3000 (or any
// free port) when the value is not a number. Validate it here, where startup
// can still stop, so a typo is not a server listening somewhere unexpected.
function validatePort(): void {
  const raw = process.env.PORT;
  if (raw === undefined || raw === "") return;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    fatal(`PORT must be a whole number from 1 to 65535 (got "${raw}")`);
  }
}

validatePort();

// Deployment presentation (ADR-0017). Anything a deployment would otherwise
// change in source is read here instead, so no customer edits code.

// Hide the logout control — for SSO deployments that sign users straight back
// in, where logging out only bounces the user back to where they were.
export const hideLogout = parseBooleanEnv("HIDE_LOGOUT");

// The profile field shown as a user's username. The OAuth callback stores only
// these fields, so any other value would show everyone as "Guest" — refuse it.
const USERNAME_FIELDS = ["preferred_username", "email", "name", "given_name", "family_name"];

function parseUsernameField(): string {
  const raw = process.env.OAUTH_USERNAME_FIELD;
  if (!raw) return "preferred_username";
  if (USERNAME_FIELDS.includes(raw)) return raw;
  fatal(`OAUTH_USERNAME_FIELD must be one of ${USERNAME_FIELDS.join(", ")} (got "${raw}")`);
}

export const oauthUsernameField = parseUsernameField();

// Where logout sends the browser: an http(s) URL, such as the identity
// provider's end-session endpoint, or a path on this instance. A
// protocol-relative "//host" is refused because a browser treats it as another
// site.
function parseLogoutRedirectUrl(): string {
  const raw = process.env.OAUTH_LOGOUT_REDIRECT_URL;
  if (!raw) return "/";
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  if (isHttpUrl(raw)) return raw;
  fatal(`OAUTH_LOGOUT_REDIRECT_URL must be an http(s) URL or a path starting with "/" (got "${raw}")`);
}

export const oauthLogoutRedirectUrl = parseLogoutRedirectUrl();

export interface SiteLogo {
  light: string;
  dark: string;
  alt: string;
}

// An optional deployment logo shown beside the Retrograde mark: an image and
// the alt text a screen reader says. A second image for the dark theme is
// optional; without one the first is shown on both (ADR-0030).
function parseSiteLogo(): SiteLogo | null {
  const light = process.env.SITE_LOGO_LIGHT_URL;
  const dark = process.env.SITE_LOGO_DARK_URL;
  const alt = process.env.SITE_LOGO_ALT;
  if (!light && !dark && !alt) return null;
  if (light && alt) return { light, dark: dark || light, alt };
  const missing = [
    ["SITE_LOGO_LIGHT_URL", light],
    ["SITE_LOGO_ALT", alt],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  fatal(
    `incomplete site logo (missing ${missing.join(", ")}): a logo needs at least SITE_LOGO_LIGHT_URL and SITE_LOGO_ALT`
  );
}

export const siteLogo = parseSiteLogo();

// What the browser needs to know about the deployment. process.env does not
// exist on the client, so each layout loader passes this down to the header.
export interface HostingConfig {
  selfHosted: boolean;
  hideLogout: boolean;
  siteLogo: SiteLogo | null;
  /** Present when people sign in with accounts Retrograde keeps itself (ADR-0030). */
  passwordSignIn?: true;
}

export const hostingConfig: HostingConfig = {
  selfHosted,
  hideLogout,
  siteLogo,
  ...(passwordSignIn && { passwordSignIn }),
};
