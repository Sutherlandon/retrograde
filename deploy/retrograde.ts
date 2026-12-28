// deploy/retrograde.ts
// What the container runs. `serve`, the default, starts the server; `init`
// prints a first .env. Node runs this file as it is, with its types stripped.
import { createRequire } from "node:module";
import { starterEnv } from "./starter_env.ts";

const [command, argument] = process.argv.slice(2);

function init(adminEmail: string | undefined): void {
  if (!adminEmail || !/^[^\s@,]+@[^\s@,]+$/.test(adminEmail)) {
    console.error("Usage: docker run --rm retrograde init you@example.com > .env");
    process.exit(1);
  }
  process.stdout.write(starterEnv({ adminEmail, version: process.env.RETROGRADE_VERSION ?? "dev" }));
  console.error("Wrote the settings, passwords included. Next: docker compose up -d");
}

function serve(): void {
  // react-router-serve stops listening on SIGTERM and lets requests finish, but
  // pooled database connections would keep the process up until Docker kills it.
  process.once("SIGTERM", () => setTimeout(() => process.exit(0), 3000).unref());
  process.argv.splice(2, Infinity, "/app/deploy/server_build.ts");
  const require = createRequire(import.meta.url);
  require("/app/node_modules/@react-router/serve/bin.js");
}

if (command === "serve") serve();
else if (command === "init") init(argument);
else {
  console.error(`Unknown command "${command}". Use "serve" or "init".`);
  process.exit(1);
}
