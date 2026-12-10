// FIX-masonry-009 pin: the Contractor Suite must follow the Light
// theme. Review 3 (live 7b05948273) found the suite kept a dark
// gradient canvas in Light theme with low-contrast nav labels: the
// gradient stops compile to literal dark rgb values the light-theme
// cascade cannot flip, and text-amber-200/300 are not flipped either.
// The cure sits the canvas on bg-zinc-950 (flips to near-white) and
// uses text-amber-400 (flips to a light-safe ink) for the heading and
// the active nav tab.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const suite = readFileSync(
  path.join(root, "concord-frontend/components/masonry/ContractorSuite.tsx"),
  "utf8",
);
const shell = suite.slice(suite.indexOf("export function ContractorSuite()"));

test("suite canvas uses the theme-flipping surface, not a dark gradient", () => {
  assert.match(shell, /rounded-xl border border-amber-700\/30 bg-zinc-950 p-4/);
  assert.doesNotMatch(shell, /bg-gradient-to-br/);
  assert.doesNotMatch(shell, /from-zinc-950/);
});

test("heading and active nav use theme-safe ink", () => {
  assert.match(shell, /text-amber-400">Contractor Suite/);
  assert.match(shell, /bg-amber-500\/20 font-semibold text-lattice-text/);
  assert.doesNotMatch(shell, /text-amber-200/);
  assert.doesNotMatch(shell, /text-amber-300/);
});
