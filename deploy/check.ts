// deploy/check.ts
// Proves the image does what INSTALL.md says, against real containers:
//
//   npm run docker:check            (checks retrograde:<version in package.json>)
//
// 1. compose.yaml with its bundled database, from an empty folder.
// 2. Two copies started at the same moment on an empty external database with
//    a private certificate authority, on a network with no internet access.
// 3. ecs-task-definition.json as ECS would run it, with nothing mounted, against
//    a database named like one on Amazon RDS.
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

// A database whose certificate comes from an authority of its own.
const databaseSetup = (host: string) => `
cd /tmp
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Check CA" -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj /CN=${host} -keyout db.key -out db.csr
printf 'subjectAltName=DNS:${host}' > san
openssl x509 -req -in db.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san -out db.pem
chown postgres db.key
exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/db.pem -c ssl_key_file=/tmp/db.key`;

function waitFor(what: string, attempt: () => void): void {
  for (let tries = 0; tries < 60; tries++) {
    try {
      attempt();
      return;
    } catch {
      execFileSync("sleep", ["0.5"]);
    }
  }
  throw new Error(`gave up waiting for ${what}`);
}

function waitForDatabase(container: string): void {
  waitFor("the external database", () => docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "corp"));
}

const sql = (container: string, user: string, ...statements: string[]): string =>
  docker("exec", container, "psql", "-qU", user, "-d", "postgres", ...statements.flatMap((statement) => ["-c", statement]));

/** Starts a database reachable as `host`, and returns its certificate authority. */
function startDatabase(container: string, network: string, host: string): string {
  docker(
    "run", "-d", "--name", container, "--network", network, "--network-alias", host,
    "-e", "POSTGRES_USER=corp", "-e", "POSTGRES_PASSWORD=corp-password",
    "--entrypoint", "/bin/sh", "postgres:17", "-ec", databaseSetup(host)
  );
  waitForDatabase(container);
  return docker("exec", container, "cat", "/tmp/ca.pem");
}

function checkExternal(): void {
  step("2. Two copies, an external database with its own CA and an ordinary login, https, no internet");
  const network = `${NAME}-offline`;
  const database = `${NAME}-db`;
  docker("network", "create", "--internal", network);
  writeFileSync(join(folder, "certs/company-ca.pem"), startDatabase(database, network, "db.corp"));
  // What a database administrator would hand over: an ordinary login that owns
  // one empty database, not a superuser.
  sql(database, "corp", "CREATE ROLE retro LOGIN PASSWORD 'retro-password'", "CREATE DATABASE retro OWNER retro");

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

const RDS_HOST = "retro.abc123.us-west-2.rds.amazonaws.com";
const ECS_SECRETS: Record<string, string> = {
  PG_PASSWORD: "rds/p@ss word",
  SESSION_SECRET: "check-session-secret-check-session-secret",
  ADMIN_PASSWORD: "check-admin-password",
};

/** The settings in ecs-task-definition.json, filled in the way INSTALL.md says to. */
function ecsSettings(container: { environment: Setting[]; secrets: Setting[] }): string {
  const changed: Record<string, string> = { PG_HOST: RDS_HOST, ADMIN_EMAIL: ADMIN };
  const plain = container.environment.map(({ name, value }) => `${name}=${changed[name] ?? value}\n`);
  const secret = container.secrets.map(({ name }) => `${name}=${ECS_SECRETS[name]}\n`);
  return [...plain, ...secret].join("") + LOGO_ENV;
}
type Setting = { name: string; value?: string };

function checkEcs(): void {
  step("3. ecs-task-definition.json as ECS runs it: nothing mounted, its CPU and memory limits, an RDS address");
  const task = JSON.parse(readFileSync(join(HERE, "ecs-task-definition.json"), "utf8"));
  const [container] = task.containerDefinitions;
  const network = `${NAME}-offline`;
  const database = `${NAME}-rds`;
  const authority = startDatabase(database, network, RDS_HOST);
  // RDS gives its customers an administrator who is not a superuser, so the
  // statements in INSTALL.md run as one here.
  sql(database, "corp", "CREATE ROLE rds_admin LOGIN CREATEROLE CREATEDB");
  sql(
    database, "rds_admin", `CREATE ROLE retrograde LOGIN PASSWORD '${ECS_SECRETS.PG_PASSWORD}'`,
    "GRANT retrograde TO CURRENT_USER", "CREATE DATABASE retrograde OWNER retrograde"
  );
  writeFileSync(join(folder, ".env"), ecsSettings(container));

  const limits = ["--cpus", String(task.cpu / 1024), "--memory", `${task.memory}m`, "--read-only", "--cap-drop", "ALL"];
  const start = (name: string, image: string) =>
    docker("run", "-d", "--name", name, "--network", network, "--env-file", ".env", ...limits, image);

  // The image as shipped must refuse this impostor, which Amazon did not sign.
  start(`${NAME}-refused`, IMAGE);
  docker("wait", `${NAME}-refused`);
  const log = execFileSync("sh", ["-c", `docker logs ${NAME}-refused 2>&1`], { encoding: "utf8" });
  if (!/could not connect to the database[\s\S]*(SELF_SIGNED_CERT|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER)/.test(log)) {
    throw new Error(`expected the certificate to be refused:\n${log}`);
  }
  console.log("  ok  a database that only claims to be on RDS is refused");

  // Then the same image with this check's authority in place of Amazon's, and
  // the logo added the way INSTALL.md shows.
  writeFileSync(join(folder, "rds-ca.pem"), authority);
  writeFileSync(
    join(folder, "Dockerfile"),
    `FROM ${IMAGE}\nCOPY branding/check-logo.svg /branding/\nCOPY rds-ca.pem /app/deploy/rds-ca.pem\n`
  );
  docker("build", "-q", "-t", `${NAME}-ecs`, ".");
  start(`${NAME}-task`, `${NAME}-ecs`);
  const [, ...healthCommand] = container.healthCheck.command;
  waitFor("the ECS health check", () => docker("exec", `${NAME}-task`, ...healthCommand));
  console.log("  ok  it starts within the task's limits, and the task's own health check passes");
  client(network, "firstVisit", [`http://${NAME}-task:3000`]);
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
  quietly(() => docker("rm", "-fv", `${NAME}-rds`, `${NAME}-refused`, `${NAME}-task`));
  quietly(() => docker("rmi", `${NAME}-ecs`));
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
  checkEcs();
  console.log("\nEverything passed.");
} catch (error) {
  const { stderr, stdout } = error as { stderr?: string; stdout?: string };
  console.error("\nFAILED:", stderr || stdout || error);
  process.exitCode = 1;
} finally {
  cleanUp();
}
