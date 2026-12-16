// FIX-civic-bonds-002 pin: a negative drive target must be refused visibly
// and create no drive. Review 3's proof (live 5650762c28d3) and B2's live
// re-walk (2026-12-08) typed -5 and a 0/5 drive was left standing. The minus
// sign never reached the guard: the target field kept numeric controlled
// state (Number("-") is NaN, the controlled input re-rendered empty, and the
// next keystroke landed as a positive 5) — the same clamp FIX-civic-bonds-005
// removed from the pledge amount (PR #3040). The server already refuses
// negatives (domain badNumericField + lib readingOrNull), so the fix is
// client-side: keep the raw text and refuse visibly.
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

test("drive target state keeps the typed text, minus sign included", () => {
  assert.match(page, /useState\('20'\)/);
  assert.match(page, /onChange=\{\(e\) => setDraftTarget\(e\.target\.value\)\}/);
  assert.doesNotMatch(page, /setDraftTarget\(Number\(e\.target\.value\)\)/);
});

test("a bad target is refused visibly and cannot create", () => {
  assert.match(page, /const targetBad = draftTarget\.trim\(\) === '' \|\| !Number\.isFinite\(draftTargetNum\) \|\| draftTargetNum < 1/);
  assert.match(page, /role="alert"[^>]*>Target must be a whole number of at least 1 spark\./);
  assert.match(page, /disabled=\{!titleReady \|\| targetBad \|\| creating\}/);
  assert.match(page, /if \(!Number\.isFinite\(target\) \|\| target < 1 \|\| Math\.trunc\(target\) < 1\) \{[\s\S]*setNote\('create: target must be at least 1'\)/);
});
