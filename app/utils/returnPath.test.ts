import { describe, it, expect } from "vitest";
import { safeReturnPath } from "./returnPath";

describe("safeReturnPath", () => {
  it.each(["/app/board/abc", "/app/dashboard?team=1", "/app/crews/1#items"])("keeps %s", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example",
    "javascript:alert(1)", "app/dashboard", "/.//evil.example", "/x/..//evil.example",
  ])("sends %j to the dashboard", (path) => {
    expect(safeReturnPath(path)).toBe("/app/dashboard");
  });
});
