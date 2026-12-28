import { describe, it, expect, vi, beforeEach } from "vitest";

const config = vi.hoisted(() => ({ passwordSignIn: true }));
vi.mock("~/server/db_config", () => ({
  get passwordSignIn() {
    return config.passwordSignIn;
  },
  adminEmail: "dana@example.com",
}));
const model = vi.hoisted(() => ({ createAccount: vi.fn(), getAccountEmail: vi.fn(), removeAccount: vi.fn(), resetPassword: vi.fn() }));
vi.mock("~/server/local_accounts", () => ({ ...model, normalizeEmail: (email: string) => email.trim().toLowerCase() }));
const requireSiteAdmin = vi.hoisted(() => vi.fn());
vi.mock("~/server/require_site_admin", () => ({ requireSiteAdmin }));

import { action } from "./admin.accounts";

const send = (fields: Record<string, string>) =>
  action({ request: new Request("http://localhost/app/admin/accounts", { method: "POST", body: new URLSearchParams(fields) }) });

beforeEach(() => {
  vi.clearAllMocks();
  config.passwordSignIn = true;
  vi.spyOn(console, "log").mockImplementation(() => {});
  requireSiteAdmin.mockResolvedValue({ id: "admin-1" });
  model.getAccountEmail.mockResolvedValue("sam@example.com");
});

describe("admin.accounts", () => {
  it("does not exist with an identity provider", async () => {
    config.passwordSignIn = false;
    await expect(send({ intent: "add" })).rejects.toMatchObject({ status: 404 });
    expect(requireSiteAdmin).not.toHaveBeenCalled();
  });

  it.each(["add", "reset", "remove"])("refuses %s to anyone but a site admin", async (intent) => {
    requireSiteAdmin.mockRejectedValue(new Response("Forbidden", { status: 403 }));
    await expect(send({ intent, userId: "u5", email: "a@b.c", username: "A" })).rejects.toMatchObject({ status: 403 });
    for (const write of [model.createAccount, model.resetPassword, model.removeAccount]) expect(write).not.toHaveBeenCalled();
  });

  it("adds someone and returns the temporary password once [ADMIN-006]", async () => {
    model.createAccount.mockResolvedValue({ temporaryPassword: "temp" });
    expect(await send({ intent: "add", email: " Sam@Example.com", username: "Sam" })).toEqual({
      issued: { email: "sam@example.com", temporaryPassword: "temp" },
    });
  });

  it.each([{ email: "sam", username: "Sam" }, { email: "sam@example.com", username: "  " }])("refuses %j", async (fields) => {
    expect(await send({ intent: "add", ...fields })).toHaveProperty("error");
    expect(model.createAccount).not.toHaveBeenCalled();
  });

  it("resets someone else's password, never the administrator's own [ADMIN-007]", async () => {
    model.resetPassword.mockResolvedValue("temp");
    expect(await send({ intent: "reset", userId: "u5" })).toHaveProperty("issued.temporaryPassword", "temp");
    expect(await send({ intent: "reset", userId: "admin-1" })).toHaveProperty("error");
    expect(model.resetPassword).toHaveBeenCalledTimes(1);
  });

  it("removes someone, but not the ADMIN_EMAIL account, which a restart would bring back [ADMIN-008]", async () => {
    expect(await send({ intent: "remove", userId: "u5" })).toEqual({ removed: "sam@example.com" });
    model.getAccountEmail.mockResolvedValue("dana@example.com");
    expect(await send({ intent: "remove", userId: "admin-1" })).toHaveProperty("error");
    expect(model.removeAccount).toHaveBeenCalledTimes(1);
  });
});
