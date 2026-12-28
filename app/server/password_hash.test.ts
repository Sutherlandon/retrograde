import { describe, it, expect } from "vitest";
import { generateTemporaryPassword, hashPassword, verifyPassword } from "./password_hash";

describe("password hashing", () => {
  it("accepts the right password and refuses a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterz", hash)).toBe(false);
  });

  it("never stores the password, and salts every hash", async () => {
    const [a, b] = await Promise.all([hashPassword("correct horse battery"), hashPassword("correct horse battery")]);
    expect(a).not.toContain("correct");
    expect(a).not.toBe(b);
  });

  it("accepts an accented password however the keyboard composed it", async () => {
    const hash = await hashPassword("caf\u00e9 au lait please");
    expect(await verifyPassword("cafe\u0301 au lait please", hash)).toBe(true);
  });

  it.each(["", "plaintext", "bcrypt$1$2$3$4$5"])("refuses a stored value it did not write: %j", async (stored) => {
    expect(await verifyPassword("anything", stored)).toBe(false);
  });

  it("generates temporary passwords that meet the length rule and do not repeat", () => {
    const made = new Set(Array.from({ length: 200 }, generateTemporaryPassword));
    expect(made.size).toBe(200);
    for (const password of made) expect(password).toMatch(/^([a-zA-Z2-9]{4}-){3}[a-zA-Z2-9]{4}$/);
  });
});
