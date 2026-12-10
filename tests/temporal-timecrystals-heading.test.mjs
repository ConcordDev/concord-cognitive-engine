// FIX-temporal-004 pin: no TimeCrystals panel was identifiable by name
// on the Temporal surface in either method (Review 3 SPLIT, dossier
// 7226, live 95687a6b, run 2026-12-06 06:05 ET; defect class:
// vocabulary-misleading). The Rhythms view renders the TimeCrystals
// component, but its heading read 'Temporal Intelligence' — the name
// 'TimeCrystals' appeared nowhere on the rendered surface. The cure
// names the panel's heading 'TimeCrystals', exact, so a literal search
// for the name finds it; the subtitle, Scan button, and expand control
// are untouched, and the working leg (Escape closes the Export menu) is
// untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/temporal/TimeCrystals.tsx"),
  "utf8",
);

test("the panel's heading names it TimeCrystals", () => {
  assert.match(panel, /<h3 className="font-medium text-white">TimeCrystals<\/h3>/);
  assert.doesNotMatch(panel, /<h3 className="font-medium text-white">Temporal Intelligence<\/h3>/);
});

test("the heading change is the only behavioural change", () => {
  assert.match(panel, /Recurring knowledge patterns/);
  assert.match(panel, /patterns discovered/);
  assert.match(panel, /Scan/);
  assert.match(panel, /setExpanded\(!expanded\)/);
});
