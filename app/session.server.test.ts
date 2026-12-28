// app/session.server.test.ts
// SESSION_SECRET and whether the cookie is Secure are settled once in
// db_config.ts (CLAUDE.md rule 5). It is Secure in production, except on a
// self-hosted instance opened at http://localhost (ADR-0030).
import { describe, it, expect, vi, beforeEach } from "vitest";

const config = vi.hoisted(() => ({ secure: false }));
vi.mock("~/server/db_config", () => ({
  sessionSecret: "test-session-secret",
  get sessionCookieSecure() {
    return config.secure;
  },
}));

beforeEach(() => {
  vi.resetModules();
  config.secure = false;
});

async function signedInCookie(): Promise<string> {
  const { getSession, commitSession } = await import("./session.server");
  const session = await getSession();
  session.set("userId", "user-1");
  return commitSession(session);
}

describe("session cookie", () => {
  it("is marked Secure when the config says so", async () => {
    config.secure = true;
    expect(await signedInCookie()).toMatch(/;\s*Secure/i);
  });

  it("is not marked Secure otherwise", async () => {
    expect(await signedInCookie()).not.toMatch(/Secure/i);
  });

  it("is signed with SESSION_SECRET, so a forged signature yields no session", async () => {
    const pair = (await signedInCookie()).split(";")[0];
    const { getSession } = await import("./session.server");
    expect((await getSession(pair)).get("userId")).toBe("user-1");

    const forged = pair.replace(/\.[^.]+$/, ".forged-signature");
    expect((await getSession(forged)).get("userId")).toBeUndefined();
  });
});
