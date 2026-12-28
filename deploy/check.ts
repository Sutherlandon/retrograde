// deploy/check.ts
// Proves the image does what INSTALL.md says, against real containers:
//
//   npm run docker:check            (checks retrograde:<version in package.json>)
//
// 1. compose.yaml with its bundled database, from an empty folder.
// 2. Two copies started at the same moment on an empty external database with
//    a private certificate authority, on a network with no internet access.
//
// Everything it creates is named retrograde-check-… and removed at the end.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const { version } = JSON.parse(readFileSync(join(HERE, "../package.json"), "utf8"));
const IMAGE = `retrograde:${version}`;
const NAME = "retrograde-check";
const PORT = "3999";
const ADMIN = "check@example.com";
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="80" height="20"/></svg>';
const LOGO_ENV = "SITE_LOGO_LIGHT_URL=/branding/check-logo.svg\nSITE_LOGO_ALT=Check\n";

// Docker Desktop shares the home folder with containers, but not always the
// system's temporary folder.
const folder = mkdtempSync(join(process.env.HOME ?? tmpdir(), `.${NAME}-`));

function docker(...args: string[]): string {
  return execFileSync("docker", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function client(network: string, scenario: string, urls: string[], env: string[] = []): string {
  const output = docker(
    "run", "--rm", "--network", network, "--env-file", ".env", ...env.flatMap((pair) => ["-e", pair]),
    "-v", `${resolve(HERE, "check_client.ts")}:/check_client.ts:ro`,
    "--entrypoint", "node", IMAGE, "/check_client.ts", scenario, ...urls
  );
  process.stdout.write(output.replace(/^BOARD=.*\n/m, ""));
  return output;
}

function step(title: string): void {
  console.log(`\n${title}`);
}

function writeSettings(change: (env: string) => string): void {
  writeFileSync(join(folder, ".env"), change(docker("run", "--rm", IMAGE, "init", ADMIN)) + LOGO_ENV);
}

function compose(...args: string[]): string {
  return docker("compose", "-p", NAME, ...args);
}

function checkBundled(): void {
  step("1. compose.yaml with the bundled database");
  writeSettings((env) => `${env}PORT=${PORT}\n`);
  compose("up", "-d", "--wait");
  const network = `${NAME}_default`;
  const url = `http://retrograde:${PORT}`;
  client(network, "firstVisit", [url]);
  const board = /BOARD=(\S+)/.exec(client(network, "makeBoard", [url]))?.[1];
  compose("down");
  compose("up", "-d", "--wait");
  client(network, "boardSurvived", [url], [`BOARD=${board}`]);
}

// A company's database: its certificate comes from the company's own authority.
const DATABASE_SETUP = `
cd /tmp
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Check CA" -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj /CN=db.corp -keyout db.key -out db.csr
printf 'subjectAltName=DNS:db.corp' > san
openssl x509 -req -in db.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san -out db.pem
chown postgres db.key
exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/db.pem -c ssl_key_file=/tmp/db.key`;

function waitForDatabase(container: string): void {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "corp");
      return;
    } catch {
      execFileSync("sleep", ["0.5"]);
    }
  }
  throw new Error("the external database did not start");
}

function checkExternal(): void {
  step("2. Two copies, an external database with its own CA and an ordinary login, https, no internet");
  const network = `${NAME}-offline`;
  const database = `${NAME}-db`;
  docker("network", "create", "--internal", network);
  docker(
    "run", "-d", "--name", database, "--network", network, "--network-alias", "db.corp",
    "-e", "POSTGRES_USER=corp", "-e", "POSTGRES_PASSWORD=corp-password",
    "--entrypoint", "/bin/sh", "postgres:17", "-ec", DATABASE_SETUP
  );
  waitForDatabase(database);
  writeFileSync(join(folder, "certs/company-ca.pem"), docker("exec", database, "cat", "/tmp/ca.pem"));
  // What a database administrator would hand over: an ordinary login that owns
  // one empty database, not a superuser.
  docker(
    "exec", database, "psql", "-qU", "corp", "-c", "CREATE ROLE retro LOGIN PASSWORD 'retro-password'",
    "-c", "CREATE DATABASE retro OWNER retro"
  );

  const url = "postgresql://retro:retro-password@db.corp:5432/retro?sslrootcert=/certs/company-ca.pem";
  writeSettings((env) =>
    env
      .replace(/^(COMPOSE_PROFILES|POSTGRES_PASSWORD)=.*\n/gm, "")
      .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${url}`)
      .replace(/^APP_URL=.*$/m, "APP_URL=https://retro.example.com")
  );
  const copies = ["a", "b"].map((letter) => `${NAME}-${letter}`);
  for (const copy of copies) {
    docker(
      "create", "--name", copy, "--network", network, "--env-file", ".env", "--read-only", "--cap-drop", "ALL",
      "-v", `${folder}/branding:/branding:ro`, "-v", `${folder}/certs:/certs:ro`, IMAGE
    );
  }
  docker("start", ...copies);
  waitUntilHealthy(copies);
  const urls = copies.map((copy) => `http://${copy}:3000`);
  client(network, "noInternet", urls);
  client(network, "firstVisit", urls);
  client(network, "twoCopies", urls);
  client(network, "lockout", urls);
}

function waitUntilHealthy(containers: string[]): void {
  const state = () => docker("inspect", "-f", "{{.State.Status}}/{{.State.Health.Status}}", ...containers).trim().split("\n");
  for (let attempt = 0; attempt < 60; attempt++) {
    if (state().every((value) => value === "running/healthy")) return;
    execFileSync("sleep", ["0.5"]);
  }
  throw new Error(`containers did not become healthy: ${state().join(", ")}\n${containers.map((name) => docker("logs", name)).join("\n")}`);
}

function cleanUp(): void {
  const quietly = (action: () => void) => {
    try {
      action();
    } catch {
      // It was never created.
    }
  };
  quietly(() => compose("--profile", "bundled-database", "down", "-v"));
  quietly(() => docker("rm", "-fv", `${NAME}-a`, `${NAME}-b`, `${NAME}-db`));
  quietly(() => docker("network", "rm", `${NAME}-offline`));
  rmSync(folder, { recursive: true, force: true });
}

try {
  console.log(`Checking ${IMAGE}`);
  copyFileSync(join(HERE, "compose.yaml"), join(folder, "compose.yaml"));
  for (const name of ["branding", "certs"]) mkdirSync(join(folder, name));
  writeFileSync(join(folder, "branding/check-logo.svg"), LOGO);
  checkBundled();
  checkExternal();
  console.log("\nEverything passed.");
} catch (error) {
  const { stderr, stdout } = error as { stderr?: string; stdout?: string };
  console.error("\nFAILED:", stderr || stdout || error);
  process.exitCode = 1;
} finally {
  cleanUp();
}
