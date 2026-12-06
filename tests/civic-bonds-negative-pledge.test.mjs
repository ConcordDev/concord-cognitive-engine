// FIX-civic-bonds-005 pin: a negative pledge amount must be refused
// visibly and create no pledge. Review 3's proof (live 5650762c28d3)
// typed -1, saw it silently clamp to 1, and the click path pledged
// that 1 spark. The clamp came from numeric controlled state:
// Number("-") is NaN, the controlled input re-rendered empty, and
// the next keystroke landed as a positive 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(REPO, "concord-frontend/app/lenses/civic-bonds/page.tsx"),
  "utf8",
);

test("pledge amount state keeps the typed text, minus sign included", () => {
  assert.match(page, /useState<Record<string, string>>\(\{\}\)/);
  assert.match(page, /const rawAmount = amounts\[b\.id\] \?\? String\(b\.denomination\)/);
  assert.match(page, /onChange=\{\(e\) => setAmounts\(\(m\) => \(\{ \.\.\.m, \[b\.id\]: e\.target\.value \}\)\)\}/);
  assert.doesNotMatch(page, /\[b\.id\]: Number\(e\.target\.value\)/);
});

test("a bad amount is refused visibly and cannot pledge", () => {
  assert.match(page, /const amountBad = rawAmount\.trim\(\) === '' \|\| badAmount\(amount, b\.denomination\)/);
  assert.match(page, /role="alert"[^>]*>Pledge must be a positive multiple of \{b\.denomination\} sparks\./);
  assert.match(page, /disabled=\{amountBad\}/);
  assert.match(page, /if \(amountBad\) \{[\s\S]*return;\s*\}\s*void act\('pledge', \{ bondId: b\.id, amount \}\);/);
});
