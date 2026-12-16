// FIX-markets-008 pin: the Propose a market dialog must wrap
// Tab/Shift+Tab focus inside itself. Review 3's proof (live
// 47484886bd) found Tab moving from "Create market" to page controls
// in both methods, with Shift+Tab traversing outside controls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(
  path.join(REPO, "concord-frontend/components/markets/PredictionMarkets.tsx"),
  "utf8",
);
const form = src.slice(src.indexOf("function CreateMarketForm"), src.indexOf("// ── Browse tab"));

test("create-market dialog traps Tab and Shift+Tab", () => {
  assert.match(form, /role="dialog"/);
  assert.match(form, /onKeyDown=\{trapTab\}/);
  assert.match(form, /e\.key !== 'Tab'/);
  assert.match(form, /e\.shiftKey && document\.activeElement === first/);
  assert.match(form, /!e\.shiftKey && document\.activeElement === last/);
  assert.match(form, /last\.focus\(\)/);
  assert.match(form, /first\.focus\(\)/);
  assert.match(form, /querySelectorAll/);
});
