// Adversarial pass (triple-check 2026-12-21), Tier 1 paths: never-list
// spelling variants a Windows/macOS filesystem would resolve onto the
// credential file itself.
import { describe, expect, it } from "vitest";
import { checkPath, neverListedWhy } from "../lib/local-fs/paths";

describe("never-list spelling variants", () => {
  it.each([
    ".envrc",
    ".env ",
    ".env.",
    " .env",
    ".env::$DATA",
    "foo.pem ",
    "foo.pem.",
    "id_rsa ",
    ".npmrc",
    "sub/.env.local",
    "SECRET/token.txt",
    "secret/token.txt",
  ])("refuses %j", (p) => {
    expect(checkPath(p).ok).toBe(false);
  });

  it("still allows ordinary files", () => {
    for (const p of ["README.md", "src/env.ts", "notes.env.md", "a/b.txt"]) {
      expect(checkPath(p).ok, p).toBe(true);
      expect(neverListedWhy(p)).toBeNull();
    }
  });
});
