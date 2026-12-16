// FIX-command-center-005 — Light theme was mixed on Command Center:
// the alert card (bg-zinc-950) flipped white under .light while the
// lens root stayed bg-black, a hard dark island that never flips.
// The fix puts the root on the theme's page-background token
// (bg-lattice-bg: #0d0d14 dark, #f5f5f7 light).
//
// Harness: source-level, the atlas-theme-tokens.test.js pattern.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fe = (...parts) => readFileSync(join(here, "..", "..", "concord-frontend", ...parts), "utf8");

const page = fe("app", "lenses", "command-center", "page.tsx");
const globals = fe("app", "globals.css");

test("the command-center page has no bg-black island", () => {
  assert.equal(page.includes("bg-black"), false);
});

test("the lens root rides the lattice page-background token", () => {
  assert.match(page, /data-lens-theme="command-center" className="relative min-h-full bg-lattice-bg/);
});

test("globals.css flips --lattice-bg under .light", () => {
  const lightStart = globals.indexOf('[data-theme="light"], .light {', globals.indexOf("--lattice-void"));
  assert.ok(lightStart > 0, "light block found");
  const grab = (block) => {
    const m = block.match(/--lattice-bg:\s*(#[0-9a-fA-F]{6})/);
    return m && m[1].toLowerCase();
  };
  const dark = grab(globals.slice(0, lightStart));
  const light = grab(globals.slice(lightStart, lightStart + 3000));
  assert.ok(dark && light, "--lattice-bg defined in both blocks");
  assert.notEqual(dark, light);
});
