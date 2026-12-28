// The rules of built-in accounts (ADR-0029) with the database mocked. The SQL
// itself runs against a real Postgres in deploy/check.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { hashPassword, verifyPassword } from "./password_hash";
import { ensureFirstAdmin } from "./local_accounts_schema";

const query = vi.fn();
const clientQuery = vi.fn();
const release = vi.fn();
vi.mock("./db_config", () => ({
  pool: {
    query: (...args: unknown[]) => query(...args),
    connect: async () => ({ query: clientQuery, release }),
  },
}));

import { changePassword, createAccount, findSessionAccount, resetPassword, signIn } from "./local_accounts";

const PASSWORD = "correct horse battery";
const none = { rows: [] };

beforeEach(() => {
  query.mockReset().mockResolvedValue(none);
  clientQuery.mockReset().mockResolvedValue(none);
  release.mockReset();
});

describe("signIn", () => {
  async function accountRow(overrides = {}) {
    return { rows: [{ user_id: "u1", password_hash: await hashPassword(PASSWORD), session_version: 3, must_change: false, ...overrides }] };
  }

  it("counts the attempt first, then clears the count when the password is right", async () => {
    query.mockResolvedValueOnce(await accountRow());
    expect(await signIn(" Dana@Example.com ", PASSWORD)).toEqual({ userId: "u1", version: 3, mustChange: false });
    expect(query.mock.calls[0][0]).toMatch(/UPDATE local_accounts\s+SET failed_attempts/);
    expect(query.mock.calls[0][1][0]).toBe("dana@example.com");
    expect(query.mock.calls[1][0]).toContain("failed_attempts = 0");
  });

  it("leaves the attempt counted when the password is wrong", async () => {
    query.mockResolvedValueOnce(await accountRow());
    expect(await signIn("dana@example.com", "wrong")).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("gives the same answer for an address with no account, or one that is locked", async () => {
    expect(await signIn("nobody@example.com", PASSWORD)).toBeNull();
  });

  it("reports a temporary password", async () => {
    query.mockResolvedValueOnce(await accountRow({ must_change: true }));
    expect((await signIn("dana@example.com", PASSWORD))?.mustChange).toBe(true);
  });
});

describe("sessions", () => {
  it("does not look up a session that carries no version, such as one from an identity provider", async () => {
    expect(await findSessionAccount("u1", undefined)).toBeUndefined();
    expect(query).not.toHaveBeenCalled();
  });

  it("raises the version when a password changes, and refuses a stale one", async () => {
    query.mockResolvedValueOnce({ rows: [{ session_version: 4 }] });
    expect(await changePassword("u1", 3, "a brand new password")).toBe(4);
    expect(query.mock.calls[0][0]).toContain("session_version = session_version + 1");
    expect(await changePassword("u1", 3, "a brand new password")).toBeNull();
  });
});

describe("the administrator's actions", () => {
  it("adds someone with a temporary password, and stores only its hash", async () => {
    clientQuery.mockImplementation(async (sql: string) => (sql.includes("INSERT INTO users") ? { rows: [{ id: "u5" }] } : none));
    const result = await createAccount({ email: " Sam@Example.com", username: "Sam " });
    if (!("temporaryPassword" in result)) throw new Error("expected a password");

    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO local_accounts"));
    const [userId, email, hash] = insert![1] as string[];
    expect([userId, email]).toEqual(["u5", "sam@example.com"]);
    expect(insert![0]).toContain("TRUE");
    expect(hash).not.toContain(result.temporaryPassword);
    expect(await verifyPassword(result.temporaryPassword, hash)).toBe(true);
    expect(release).toHaveBeenCalled();
  });

  it("refuses a name someone already has, because crews and admin grants look people up by it", async () => {
    clientQuery.mockImplementation(async (sql: string) => (sql.includes("SELECT 1 FROM users u") ? { rows: [{}] } : none));
    expect(await createAccount({ email: "sam2@example.com", username: "Sam" })).toEqual({ error: expect.stringContaining("Sam") });
  });

  it("says so when the address already has an account", async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO users")) return { rows: [{ id: "u5" }] };
      if (sql.includes("INSERT INTO local_accounts")) throw Object.assign(new Error("duplicate"), { code: "23505" });
      return none;
    });
    expect(await createAccount({ email: "sam@example.com", username: "Sam" })).toEqual({ error: "sam@example.com already has an account." });
    expect(clientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("resets a password to a temporary one and signs the account out", async () => {
    query.mockResolvedValueOnce({ rows: [{ user_id: "u5" }] });
    expect(await resetPassword("u5")).toMatch(/^[\w-]{19}$/);
    expect(query.mock.calls[0][0]).toContain("must_change = TRUE");
    expect(query.mock.calls[0][0]).toContain("session_version = session_version + 1");
    expect(await resetPassword("gone")).toBeNull();
  });
});

describe("ensureFirstAdmin", () => {
  const admin = { email: "dana@example.com", password: PASSWORD };

  it("creates the account on the first start", async () => {
    const client = { query: vi.fn(async (sql: string) => (sql.includes("INSERT INTO users") ? { rows: [{ id: "u1" }] } : none)) };
    expect(await ensureFirstAdmin(client as never, admin)).toBe("created");
  });

  it("leaves a password the administrator changed alone on later starts", async () => {
    const row = { user_id: "u1", env_password_hash: await hashPassword(PASSWORD) };
    const client = { query: vi.fn(async () => ({ rows: [row] })) };
    expect(await ensureFirstAdmin(client as never, admin)).toBe("unchanged");
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("resets the password when ADMIN_PASSWORD itself changes, so a locked-out administrator gets back in", async () => {
    const row = { user_id: "u1", env_password_hash: await hashPassword("an older password") };
    const client = { query: vi.fn(async (_sql: string) => ({ rows: [row] })) };
    expect(await ensureFirstAdmin(client as never, admin)).toBe("reset");
    expect(client.query.mock.calls[1][0]).toContain("session_version = session_version + 1");
  });
});
