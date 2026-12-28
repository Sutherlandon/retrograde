import { describe, it, expect } from "vitest";
import { starterEnv } from "./starter_env";

const parse = (text: string) =>
  Object.fromEntries(
    text.split("\n").filter((line) => /^[A-Z]/.test(line)).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])
  );

describe("starterEnv", () => {
  const env = parse(starterEnv({ adminEmail: "dana@example.com", version: "9.9.9" }));

  it("fills in everything the bundled setup needs", () => {
    expect(env).toMatchObject({ RETROGRADE_VERSION: "9.9.9", ADMIN_EMAIL: "dana@example.com", COMPOSE_PROFILES: "bundled-database" });
    expect(new URL(env.DATABASE_URL).password).toBe(env.POSTGRES_PASSWORD);
  });

  it("generates secrets that differ every time and need no quoting", () => {
    const again = parse(starterEnv({ adminEmail: "dana@example.com", version: "9.9.9" }));
    for (const [name, length] of [["ADMIN_PASSWORD", 20], ["SESSION_SECRET", 48], ["POSTGRES_PASSWORD", 32]] as const) {
      expect(env[name]).toMatch(new RegExp(`^[a-zA-Z0-9]{${length}}$`));
      expect(again[name]).not.toBe(env[name]);
    }
  });
});
