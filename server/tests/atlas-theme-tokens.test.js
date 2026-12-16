// FIX-atlas-004 — the Atlas lens stayed dark in Light theme: its shell
// frame and page surfaces used hard-coded hex backgrounds
// (bg-[#0d1117] / bg-[#0a0c10] / bg-[#111]), which never flip, while
// the theme remap inverted the text on them to near-black. The fix
// migrates those surfaces onto the lattice tokens (bg-lattice-deep /
// bg-lattice-void / bg-lattice-surface / border-lattice-border),
// whose CSS vars flip under .light.
//
// Harness: source-level, the house-contrast.test.js pattern — reads
// the frontend sources from the repo tree and asserts (a) no arbitrary
// dark-hex background classes remain in the two files, (b) the shell
// frame carries the lattice tokens, and (c) globals.css actually
// flips the vars those tokens ride on between its dark root block
// and its .light block.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fe = (...parts) => readFileSync(join(here, "..", "..", "concord-frontend", ...parts), "utf8");

const shell = fe("components", "atlas", "AtlasShell.tsx");
const page = fe("app", "lenses", "atlas", "page.tsx");
const globals = fe("app", "globals.css");

test("no hard-coded dark-hex background classes remain in the atlas shell or page", () => {
  for (const [name, src] of [["AtlasShell.tsx", shell], ["page.tsx", page]]) {
    const hits = src.match(/bg-\[#[0-9a-fA-F]{3,8}\]/g) || [];
    assert.deepEqual(hits, [], `${name} still carries hard-coded hex backgrounds: ${hits.join(", ")}`);
  }
});

test("the shell frame rides the lattice tokens", () => {
  assert.match(shell, /bg-lattice-deep/);
  assert.match(shell, /bg-lattice-void/);
  assert.match(shell, /border-lattice-border/);
  assert.match(page, /bg-lattice-surface/);
});

test("globals.css flips the lattice vars the fix rides on under .light", () => {
  const lightStart = globals.indexOf('[data-theme="light"], .light {', globals.indexOf("--lattice-void"));
  assert.ok(lightStart > 0, "light block found");
  const darkBlock = globals.slice(0, lightStart);
  const lightBlock = globals.slice(lightStart, lightStart + 3000);
  for (const v of ["--lattice-void", "--lattice-deep", "--lattice-surface"]) {
    const grab = (block) => {
      const m = block.match(new RegExp(`${v}:\\s*(#[0-9a-fA-F]{6})`));
      return m && m[1].toLowerCase();
    };
    const dark = grab(darkBlock);
    const light = grab(lightBlock);
    assert.ok(dark && light, `${v} defined in both blocks`);
    assert.notEqual(dark, light, `${v} flips between themes`);
  }
});
