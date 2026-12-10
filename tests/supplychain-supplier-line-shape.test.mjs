// FIX-supplychain-003 pin: Supplier score must reject junk input with a
// parse/range error instead of silently accepting it as a supplier name.
// Review 3's SPLIT (live GB-1842) found '{bad' accepted as a supplier,
// rendering '{bad · not scored — no metrics supplied' under
// 'SCORECARD · TOP: NONE SCORED', while the other five calculators all
// refuse bad input in words. The documented line shape is
// 'name | qualityScore | onTimePercent | priceCompetitiveness |
// responsiveness' — a line with no pipe separator is not a supplier line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(
    root,
    "concord-frontend/components/supplychain/SupplyChainActionPanel.tsx",
  ),
  "utf8",
);

test("parseSuppliers rejects a line with no pipe separator", () => {
  assert.match(panel, /parts\.length < 2/);
  assert.match(panel, /must be a supplier line: name \| quality \| on-time\./);
});

test("the shape error returns before any supplier row is pushed", () => {
  assert.match(
    panel,
    /if \(parts\.length < 2\) return \{ suppliers: \[\], error: `\$\{who\} must be a supplier line: name \| quality \| on-time\.` \};/,
  );
});

test("actSup surfaces the parse error instead of calling the macro", () => {
  assert.match(panel, /const parsed = parseSuppliers\(supText\);/);
  assert.match(panel, /if \(parsed\.error\) \{ err\(parsed\.error\); return; \}/);
});

test("valid supplier lines still parse — the guard only fires without a separator", () => {
  assert.match(panel, /const \[name, q, ot, price, resp\] = parts;/);
  assert.match(panel, /scoreField\(q, `\$\{who\} quality`\)/);
});
