import { describe, it, expect, vi, beforeEach } from "vitest";

const query = vi.fn();
const env = vi.hoisted(() => ({ selfHosted: true, adminEmail: "dana@example.com" as string | null }));
vi.mock("./db_config", () => ({
  pool: { query: (...args: unknown[]) => query(...args) },
  siteAdminIds: ["sub-listed"],
  get selfHosted() {
    return env.selfHosted;
  },
  get adminEmail() {
    return env.adminEmail;
  },
}));

import { checkSiteAdmin, unverifiedAdminNotice } from "./site_admin";

beforeEach(() => {
  query.mockReset();
  env.selfHosted = true;
  env.adminEmail = "dana@example.com";
});

describe("checkSiteAdmin", () => {
  it("accepts an account listed in SITE_ADMIN_IDS", async () => {
    query.mockResolvedValueOnce({ rows: [{ external_id: "sub-listed" }] });
    expect(await checkSiteAdmin("u1")).toEqual({ isSiteAdmin: true, externalId: "sub-listed" });
  });

  it("accepts the account whose verified address is ADMIN_EMAIL", async () => {
    query.mockResolvedValueOnce({ rows: [{ external_id: "sub-2" }] }).mockResolvedValueOnce({ rows: [{}] });
    expect((await checkSiteAdmin("u2")).isSiteAdmin).toBe(true);
    expect(query.mock.calls[1][0]).toContain("email_verified");
    expect(query.mock.calls[1][1]).toEqual(["u2", "dana@example.com"]);
  });

  it("refuses everyone else", async () => {
    query.mockResolvedValueOnce({ rows: [{ external_id: "sub-3" }] }).mockResolvedValueOnce({ rows: [] });
    expect((await checkSiteAdmin("u3")).isSiteAdmin).toBe(false);
  });

  it("never looks at email on the hosted service", async () => {
    env.selfHosted = false;
    env.adminEmail = null;
    query.mockResolvedValueOnce({ rows: [{ external_id: "sub-4" }] });
    expect((await checkSiteAdmin("u4")).isSiteAdmin).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("unverifiedAdminNotice", () => {
  it("gives the id to put in SITE_ADMIN_IDS", () => {
    expect(unverifiedAdminNotice({ sub: "abc", email: "Dana@example.com" })).toContain('SITE_ADMIN_IDS="abc"');
  });

  it("says nothing for a verified address, or for anyone else", () => {
    expect(unverifiedAdminNotice({ sub: "abc", email: "dana@example.com", email_verified: true })).toBeNull();
    expect(unverifiedAdminNotice({ sub: "abc", email: "sam@example.com" })).toBeNull();
  });
});
