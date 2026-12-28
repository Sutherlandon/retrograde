// AUTH-005 and AUTH-006: signing in with a built-in account and choosing a
// password (ADR-0029), through the real session cookie.
import { describe, it, expect, vi, beforeEach } from "vitest";

const config = vi.hoisted(() => ({ passwordSignIn: true }));
vi.mock("~/server/db_config", () => ({
  get passwordSignIn() {
    return config.passwordSignIn;
  },
  sessionSecret: "test",
  sessionCookieSecure: false,
  siteLogo: null,
  MIN_PASSWORD_LENGTH: 12,
}));

const accounts = vi.hoisted(() => ({ signIn: vi.fn(), changePassword: vi.fn(), getAccountEmail: vi.fn() }));
vi.mock("~/server/local_accounts", () => ({ ...accounts, MAX_FAILED_ATTEMPTS: 5, LOCK_MINUTES: 5 }));
vi.mock("~/server/team_model", () => ({ ensurePersonalTeam: vi.fn(async () => "team") }));
const requireRegisteredUser = vi.hoisted(() => vi.fn());
vi.mock("~/hooks/useAuth", () => ({ requireRegisteredUser }));

import * as signInPage from "./sign-in";
import * as changePage from "./change-password";
import { getSession } from "~/session.server";

const NEW = "a brand new password";

function post(path: string, fields: Record<string, string>, cookie = "") {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    body: new URLSearchParams(fields),
    headers: { Cookie: cookie },
  });
}
const cookieOf = (response: Response) => response.headers.get("Set-Cookie")!.split(";")[0];

beforeEach(() => {
  vi.clearAllMocks();
  config.passwordSignIn = true;
  vi.spyOn(console, "log").mockImplementation(() => {});
  requireRegisteredUser.mockImplementation(async () => {
    throw new Response(null, { status: 302 });
  });
});

describe("signing in [AUTH-005]", () => {
  it("opens a session that carries the account's version, and returns to the page asked for", async () => {
    accounts.signIn.mockResolvedValue({ userId: "u1", version: 7, mustChange: false });
    const response = await signInPage.action({
      request: post("/auth/sign-in", { email: "d@example.com", password: "x", returnTo: "/app/board/b1" }),
    });
    expect(response.headers.get("Location")).toBe("/app/board/b1");
    const session = await getSession(cookieOf(response));
    expect([session.get("userId"), session.get("accountVersion")]).toEqual(["u1", 7]);
  });

  it("does not follow a return address on another site", async () => {
    accounts.signIn.mockResolvedValue({ userId: "u1", version: 7, mustChange: false });
    const response = await signInPage.action({
      request: post("/auth/sign-in", { email: "d@example.com", password: "x", returnTo: "https://evil.example" }),
    });
    expect(response.headers.get("Location")).toBe("/app/dashboard");
  });

  it("answers 401 without a session when refused", async () => {
    accounts.signIn.mockResolvedValue(null);
    const response = await signInPage.action({ request: post("/auth/sign-in", { email: "d@example.com", password: "x" }) });
    expect(response.status).toBe(401);
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it("does not sign in with a temporary password, only opens the page that replaces it", async () => {
    accounts.signIn.mockResolvedValue({ userId: "u1", version: 7, mustChange: true });
    const response = await signInPage.action({ request: post("/auth/sign-in", { email: "d@example.com", password: "x" }) });
    expect(response.headers.get("Location")).toMatch(/^\/auth\/change-password/);
    expect((await getSession(cookieOf(response))).get("userId")).toBeUndefined();
  });
});

describe("changing a password [AUTH-006]", () => {
  async function withTemporaryPassword() {
    accounts.signIn.mockResolvedValueOnce({ userId: "u1", version: 7, mustChange: true });
    return cookieOf(await signInPage.action({ request: post("/auth/sign-in", { email: "d@example.com", password: "x" }) }));
  }

  it("signs in once a temporary password is replaced", async () => {
    accounts.changePassword.mockResolvedValue(8);
    const cookie = await withTemporaryPassword();
    const response = await changePage.action({
      request: post("/auth/change-password", { newPassword: NEW, confirmPassword: NEW }, cookie),
    });
    expect(accounts.changePassword).toHaveBeenCalledWith("u1", 7, NEW);
    const session = await getSession(cookieOf(response));
    expect([session.get("userId"), session.get("accountVersion"), session.get("passwordChange")]).toEqual(["u1", 8, undefined]);
  });

  it.each([
    ["too short", { newPassword: "short", confirmPassword: "short" }],
    ["mistyped", { newPassword: NEW, confirmPassword: `${NEW}!` }],
  ])("refuses a new password that is %s", async (_label, fields) => {
    const response = await changePage.action({ request: post("/auth/change-password", fields, await withTemporaryPassword()) });
    expect(response.status).toBe(422);
    expect(accounts.changePassword).not.toHaveBeenCalled();
  });

  it("asks a signed-in user for the current password again", async () => {
    requireRegisteredUser.mockResolvedValue({ id: "u1" });
    accounts.getAccountEmail.mockResolvedValue("d@example.com");
    accounts.signIn.mockResolvedValueOnce(null);
    const response = await changePage.action({
      request: post("/auth/change-password", { currentPassword: "wrong", newPassword: NEW, confirmPassword: NEW }),
    });
    expect(accounts.signIn).toHaveBeenCalledWith("d@example.com", "wrong");
    expect(response.status).toBe(422);
    expect(accounts.changePassword).not.toHaveBeenCalled();
  });

  it("sends a visitor with neither to sign in", async () => {
    const response = changePage.action({ request: post("/auth/change-password", { newPassword: NEW, confirmPassword: NEW }) });
    await expect(response).rejects.toMatchObject({ status: 302 });
  });

  it("starts over when the account was reset in the meantime", async () => {
    accounts.changePassword.mockResolvedValue(null);
    const response = await changePage.action({
      request: post("/auth/change-password", { newPassword: NEW, confirmPassword: NEW }, await withTemporaryPassword()),
    });
    expect(response.headers.get("Location")).toBe("/auth/sign-in");
    expect((await getSession(cookieOf(response))).get("userId")).toBeUndefined();
  });
});

describe("with an identity provider, the hosted service included", () => {
  it("neither page exists", async () => {
    config.passwordSignIn = false;
    const get = (path: string) => ({ request: new Request(`http://localhost:3000${path}`) });
    await expect(signInPage.loader(get("/auth/sign-in"))).rejects.toMatchObject({ status: 404 });
    await expect(signInPage.action({ request: post("/auth/sign-in", {}) })).rejects.toMatchObject({ status: 404 });
    await expect(changePage.loader(get("/auth/change-password"))).rejects.toMatchObject({ status: 404 });
    await expect(changePage.action({ request: post("/auth/change-password", {}) })).rejects.toMatchObject({ status: 404 });
    expect(accounts.signIn).not.toHaveBeenCalled();
  });
});
