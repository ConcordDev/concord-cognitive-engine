// FIX-privacy-001 pin: a DPO create that the server refuses must not
// linger in the UI as if saved. Review 3 (live 7b05948273) saw Consent
// Audit and Data Inventory creates appear, then vanish on tab switch
// and reload, while the generic error did not say the record was not
// saved. The panel now rolls the optimistic row back on a failed
// dpoSet and states the refusal as not saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/privacy/DpoStudioPanel.tsx"),
  "utf8",
);

function section(start, end) {
  const a = panel.indexOf(start);
  const b = panel.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `section ${start} not found`);
  return panel.slice(a, b);
}

test("inventory save failure rolls back and says not saved", () => {
  const inv = section("function InventoryTool()", "// ── Consent Audit tool");
  assert.match(inv, /persist = useCallback\(async \(next: DataItemRow\[\], previous: DataItemRow\[\]\)/);
  assert.match(inv, /if \(!r\.data\.ok\) \{\s*setRows\(previous\);/);
  assert.match(inv, /Not saved — this change was not stored/);
  assert.match(inv, /<p role="alert" className="text-xs text-rose-400">\{error\}<\/p>/);
});

test("consent save failure rolls back and says not saved", () => {
  const consent = section("function ConsentTool()", "// ── DPIA tool");
  assert.match(consent, /persist = useCallback\(async \(next: ConsentRow\[\], previous: ConsentRow\[\]\)/);
  assert.match(consent, /if \(!r\.data\.ok\) \{\s*setRows\(previous\);/);
  assert.match(consent, /Not saved — this change was not stored/);
  assert.match(consent, /<p role="alert" className="text-xs text-rose-400">\{error\}<\/p>/);
});
