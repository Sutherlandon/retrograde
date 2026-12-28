// app/server/db_config.self_hosted.test.ts
// The settings that make a self-hosted install one step (ADR-0030): how people
// sign in, who the first administrator is, and the address the instance is
// opened at. The hosted service must read none of them.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const connectionStrings = vi.hoisted((): string[] => []);
vi.mock("pg", async () => {
  const { EventEmitter } = await vi.importActual<typeof import("node:events")>("node:events");
  return {
    Pool: class extends EventEmitter {
      constructor(config: { connectionString: string }) {
        super();
        connectionStrings.push(config.connectionString);
      }
    },
  };
});
vi.mock("./db_init", () => ({ initializeDatabase: async () => {} }));

const originalEnv = { ...process.env };

const OAUTH = {
  OAUTH_CLIENT_ID: "client",
  OAUTH_CLIENT_SECRET: "secret",
  OAUTH_AUTHORIZATION_URL: "https://sso.example.com/authorize",
  OAUTH_TOKEN_URL: "https://sso.example.com/token",
  OAUTH_USERINFO_URL: "https://sso.example.com/userinfo",
};
const BUILT_IN = {
  APP_URL: "https://retro.example.com",
  ADMIN_EMAIL: "Dana@Example.com",
  ADMIN_PASSWORD: "correct horse battery",
};
const HOSTED = {
  ...OAUTH,
  SELF_HOSTED: "",
  OAUTH_SCOPES: "openid",
  OAUTH_REDIRECT_URI: "https://retrograde.sh/auth/callback",
  SITE_ADMIN_IDS: "auth0|1",
  STRIPE_RESTRICTED_KEY: "rk",
  STRIPE_WEBHOOK_SECRET: "whsec",
  STRIPE_PRICE_ID: "price",
  CRON_SECRET: "cron",
};

beforeEach(() => {
  connectionStrings.length = 0;
  vi.resetModules();
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  process.env = {
    PATH: originalEnv.PATH,
    NODE_ENV: "production",
    SELF_HOSTED: "true",
    DATABASE_URL: "postgresql://u:p@db/retrograde",
    SESSION_SECRET: "session-secret",
  };
});
afterEach(() => {
  process.env = originalEnv;
});

async function load(env: Record<string, string>) {
  Object.assign(process.env, env);
  return import("./db_config");
}

async function fatalFor(env: Record<string, string>): Promise<string> {
  vi.spyOn(process, "exit").mockImplementation((() => {
    throw new Error("exit");
  }) as never);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(load(env)).rejects.toThrow("exit");
  expect(error).toHaveBeenCalledTimes(1);
  return String(error.mock.calls[0][0]);
}

describe("built-in accounts", () => {
  it("needs only an address, an administrator, a database and a session secret", async () => {
    const config = await load(BUILT_IN);
    expect(config.passwordSignIn).toBe(true);
    expect(config.adminEmail).toBe("dana@example.com");
    expect(config.adminPassword).toBe("correct horse battery");
    expect(config.siteAdminIds).toEqual([]);
    expect(config.sessionCookieSecure).toBe(true);
  });

  it("names both ways to sign in when neither is configured", async () => {
    const message = await fatalFor({ APP_URL: "https://retro.example.com" });
    expect(message).toContain("ADMIN_PASSWORD");
    expect(message).toContain("OAUTH_CLIENT_ID");
  });

  it("refuses ADMIN_PASSWORD next to an identity provider, rather than ignoring one of them", async () => {
    const message = await fatalFor({ ...BUILT_IN, ...OAUTH });
    expect(message).toContain("ADMIN_PASSWORD");
    expect(message).toContain("OAUTH_CLIENT_ID");
  });

  it.each(["APP_URL", "ADMIN_EMAIL"])("refuses to boot without %s", async (name) => {
    expect(await fatalFor({ ...BUILT_IN, [name]: "" })).toContain(name);
  });

  it("refuses a short administrator password without printing it", async () => {
    const message = await fatalFor({ ...BUILT_IN, ADMIN_PASSWORD: "hunter2" });
    expect(message).toContain("12 characters");
    expect(message).not.toContain("hunter2");
  });

  it.each(["dana", "a@b, c@d"])("refuses ADMIN_EMAIL=%s", async (value) => {
    expect(await fatalFor({ ...BUILT_IN, ADMIN_EMAIL: value })).toContain("ADMIN_EMAIL");
  });
});

describe("an identity provider", () => {
  it("takes the first administrator by email, and defaults the scopes and callback", async () => {
    const config = await load({ ...OAUTH, APP_URL: "https://retro.example.com", ADMIN_EMAIL: "dana@example.com" });
    expect(config.passwordSignIn).toBe(false);
    expect(config.siteAdminIds).toEqual([]);
    expect(config.oauthScopes).toBe("openid profile email");
    expect(config.oauthRedirectUri).toBe("https://retro.example.com/auth/callback");
  });

  it("still boots with the 2.x settings alone", async () => {
    const config = await load({
      ...OAUTH,
      OAUTH_SCOPES: "openid",
      OAUTH_REDIRECT_URI: "https://old.example.com/auth/callback",
      SITE_ADMIN_IDS: "sub-1",
    });
    expect(config.siteAdminIds).toEqual(["sub-1"]);
    expect(config.oauthScopes).toBe("openid");
    expect(config.oauthRedirectUri).toBe("https://old.example.com/auth/callback");
    expect(config.sessionCookieSecure).toBe(true);
  });

  it("still requires an administrator", async () => {
    expect(await fatalFor({ ...OAUTH, APP_URL: "https://retro.example.com" })).toContain("SITE_ADMIN_IDS");
  });

  it("names the provider setting that is missing", async () => {
    const { OAUTH_TOKEN_URL: _omitted, ...partial } = OAUTH;
    expect(await fatalFor({ ...partial, APP_URL: "https://retro.example.com", ADMIN_EMAIL: "d@example.com" })).toContain("OAUTH_TOKEN_URL");
  });
});

describe("APP_URL", () => {
  it.each(["http://localhost:3000", "http://127.0.0.1:8080", "http://[::1]:3000"])(
    "turns the Secure cookie off at %s, where a browser would drop it",
    async (url) => {
      const config = await load({ ...BUILT_IN, APP_URL: url });
      expect(config.sessionCookieSecure).toBe(false);
      expect(config.appUrl).toBe(url);
    }
  );

  it.each(["http://retro.example.com", "http://localhost.example.com", "retro.example.com", "https://retro.example.com/app"])(
    "refuses %s",
    async (url) => {
      expect(await fatalFor({ ...BUILT_IN, APP_URL: url })).toContain("APP_URL");
    }
  );

  it("accepts a trailing slash", async () => {
    expect((await load({ ...BUILT_IN, APP_URL: "https://retro.example.com/" })).appUrl).toBe("https://retro.example.com");
  });
});

// Behind an HTTPS proxy React Router sees http and the browser says https, so
// it needs to be told which address is ours (deploy/server_build.ts).
describe("actionOrigins", () => {
  it("is the host of APP_URL, or of the OAuth callback on an instance from before APP_URL", async () => {
    expect((await load(BUILT_IN)).actionOrigins).toEqual(["retro.example.com"]);
    vi.resetModules();
    delete process.env.APP_URL;
    delete process.env.ADMIN_PASSWORD;
    const older = { ...OAUTH, OAUTH_REDIRECT_URI: "https://old.example.com:8443/auth/callback", SITE_ADMIN_IDS: "s" };
    expect((await load(older)).actionOrigins).toEqual(["old.example.com:8443"]);
  });
});

describe("site logo", () => {
  it("shows one image on both themes when there is no dark one", async () => {
    const { siteLogo } = await load({ ...BUILT_IN, SITE_LOGO_LIGHT_URL: "/branding/logo.svg", SITE_LOGO_ALT: "Acme" });
    expect(siteLogo).toEqual({ light: "/branding/logo.svg", dark: "/branding/logo.svg", alt: "Acme" });
  });
});

describe("an Amazon RDS database", () => {
  const RDS = "retro.abc123.us-west-2.rds.amazonaws.com";

  it("is trusted from DATABASE_URL or the PG_* parts, with nothing to mount", async () => {
    await load({ ...BUILT_IN, DATABASE_URL: `postgresql://u:p@${RDS}/retro` });
    vi.resetModules();
    delete process.env.DATABASE_URL;
    await load({ PG_HOST: RDS, PG_USER: "u", PG_PASSWORD: "p", PG_SCHEMA: "retro" });
    expect(connectionStrings).toHaveLength(2);
    expect(connectionStrings[0]).toMatch(/\?sslrootcert=.*rds-ca\.pem$/);
    expect(connectionStrings[1]).toBe(connectionStrings[0]);
  });
});

describe("the hosted service", () => {
  it("connects with the string it was given, even to RDS", async () => {
    const url = "postgresql://u:p@retro.abc123.us-west-2.rds.amazonaws.com/retro";
    await load({ ...HOSTED, DATABASE_URL: url });
    expect(connectionStrings).toEqual([url]);
  });

  it("ignores every setting above", async () => {
    const config = await load({ ...HOSTED, ...BUILT_IN, APP_URL: "http://localhost:3000", ADMIN_PASSWORD: "x" });
    expect(config.passwordSignIn).toBe(false);
    expect(config.adminEmail).toBeNull();
    expect(config.appUrl).toBeNull();
    expect(config.sessionCookieSecure).toBe(true);
    expect(config.siteAdminIds).toEqual(["auth0|1"]);
    expect(config.oauthRedirectUri).toBe("https://retrograde.sh/auth/callback");
  });

  it("still requires SITE_ADMIN_IDS when ADMIN_EMAIL is set", async () => {
    expect(await fatalFor({ ...HOSTED, SITE_ADMIN_IDS: "", ADMIN_EMAIL: "d@example.com" })).toContain("SITE_ADMIN_IDS");
  });
});
