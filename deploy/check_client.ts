// deploy/check_client.ts
// The requests check.ts makes. It runs inside a container on the instance's own
// Docker network, so it also works where that network has no way out.
//
// Usage: check_client.ts <scenario> <base URL> [<second base URL>]
import assert from "node:assert/strict";

const [scenario, baseUrl, secondUrl = baseUrl] = process.argv.slice(2);
const email = process.env.ADMIN_EMAIL ?? "";
const password = process.env.ADMIN_PASSWORD ?? "";

const passed = (what: string) => console.log(`  ok  ${what}`);

/** A browser, as far as this needs one: it keeps the session cookie and does not follow redirects. */
class Visitor {
  cookie = "";

  readonly origin: string;

  constructor(origin = process.env.APP_URL ?? "") {
    this.origin = origin;
  }

  async send(url: string, form?: Record<string, string>): Promise<Response> {
    const response = await fetch(url, {
      method: form ? "POST" : "GET",
      body: form && new URLSearchParams(form),
      // As a browser would behind an HTTPS proxy: the address in the address
      // bar, though the proxy talks plain HTTP to the container.
      headers: { Cookie: this.cookie, ...(form && { Origin: this.origin }) },
      redirect: "manual",
    });
    const cookie = response.headers.get("set-cookie");
    if (cookie) this.cookie = cookie.split(";")[0];
    return response;
  }

  async signIn(address: string, secret: string): Promise<Response> {
    return this.send(`${baseUrl}/auth/sign-in`, { email: address, password: secret });
  }
}

const location = (response: Response) => response.headers.get("location") ?? "";

async function signedInAdmin(): Promise<Visitor> {
  const admin = new Visitor();
  assert.equal(location(await admin.signIn(email, password)), "/app/dashboard");
  return admin;
}

async function firstVisit(): Promise<void> {
  const stranger = new Visitor();
  assert.match(location(await stranger.send(`${baseUrl}/app/dashboard`)), /^\/auth\/login/);
  assert.equal((await stranger.signIn(email, "not the password")).status, 401);
  assert.equal((await new Visitor("https://evil.example").signIn(email, password)).status, 400);
  passed("a visitor is sent to sign in; a wrong password, or a form on another site, is refused");

  const admin = await signedInAdmin();
  const dashboard = await (await admin.send(`${baseUrl}/app/admin/dashboard`)).text();
  assert.match(dashboard, /Add someone/);
  passed("the first administrator signs in and sees the admin dashboard");

  assert.match(dashboard, /src="\/branding\/check-logo\.svg"/);
  const logo = await stranger.send(`${baseUrl}/branding/check-logo.svg`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get("content-type"), "image/svg+xml");
  passed("the custom logo is on the page and is served");

  const outside = [...dashboard.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(outside, []);
  passed("the page loads nothing from another site");
}

async function createBoard(admin: Visitor): Promise<string> {
  const path = location(await admin.send(`${baseUrl}/app/dashboard`, { title: "Kept across restarts" }));
  assert.match(path, /^\/app\/board\//);
  return path.split("/").pop()!;
}

async function assertBoard(visitor: Visitor, url: string, id: string): Promise<void> {
  const board = await (await visitor.send(`${url}/api/v1/boards/${id}`)).json();
  assert.equal(board.title, "Kept across restarts");
}

async function twoCopies(): Promise<void> {
  const admin = await signedInAdmin();
  await assertBoard(admin, secondUrl, await createBoard(admin));
  passed("a session and a board made on one copy work on the other");
}

async function lockout(): Promise<void> {
  const guesses = await Promise.all(Array.from({ length: 12 }, () => new Visitor().signIn(email, "guess")));
  assert.ok(guesses.every((response) => response.status === 401));
  assert.equal((await new Visitor().signIn(email, password)).status, 401);
  passed("twelve wrong passwords at once lock the account, even for the right one");
}

async function noInternet(): Promise<void> {
  await assert.rejects(fetch("https://registry.npmjs.org", { signal: AbortSignal.timeout(5000) }));
  passed("the network really has no way out");
}

// Prints the board's id for check.ts to hand back after the restart.
async function makeBoard(): Promise<void> {
  console.log(`BOARD=${await createBoard(await signedInAdmin())}`);
}

async function boardSurvived(): Promise<void> {
  await assertBoard(await signedInAdmin(), baseUrl, process.env.BOARD ?? "");
  passed("after a restart the administrator still signs in and the board is there");
}

const scenarios: Record<string, () => Promise<void>> = {
  firstVisit, makeBoard, boardSurvived, twoCopies, noInternet, lockout,
};
await scenarios[scenario]();
