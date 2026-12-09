// FIX-world-observatory-export_nothing-096 pin: Export JSON produced
// no download and no toast (Review 3 FAILING, dossier 5953, live
// 708345fb0c, run 2026-12-05 17:44–17:47 ET). Live exercise on the
// current build (Tester, 2026-12-08 00:00 ET) SPLIT the premise: the
// file DID land on the first click — world-observatory-2026-12-08-
// 05-00-29.json, 4,645 bytes, valid JSON, 18 worlds — but NO toast,
// notice, or confirmation appeared at all. The download mechanism is
// untouched; the cure is the missing confirmation: exportObservatory
// returns the filename and world count, the buttons store a receipt,
// and a role='status' notice names the file and the count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/app/lenses/world-observatory/page.tsx"),
  "utf8",
);

test("exportObservatory returns the filename and world count", () => {
  assert.match(page, /return \{ name, count: overview\.length \};/);
});

test("the export buttons go through a handler that stores a receipt", () => {
  assert.match(page, /const \[exportReceipt, setExportReceipt\] = useState<\{ name: string; count: number; format: 'json' \| 'csv' \} \| null>\(null\);/);
  assert.match(page, /const handleExport = useCallback\(\(format: 'json' \| 'csv'\) => \{/);
  assert.match(page, /onClick=\{\(\) => handleExport\('json'\)\}/);
  assert.match(page, /onClick=\{\(\) => handleExport\('csv'\)\}/);
});

test("a role=status notice names the file and the world count", () => {
  assert.match(page, /<div role="status" className="flex items-center gap-2 rounded-md border border-emerald-500\/40 bg-emerald-500\/10/);
  assert.match(page, /Exported \{exportReceipt\.name\} — \{exportReceipt\.count\} world/);
});

test("the download mechanism itself is unchanged", () => {
  assert.match(page, /const url = URL\.createObjectURL\(blob\);/);
  assert.match(page, /a\.href = url; a\.download = name; a\.click\(\);/);
  assert.match(page, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 5000\);/);
});

test("the 005 contrast cure still rides in this file", () => {
  assert.match(page, /FIX-world-observatory-005/);
  assert.match(page, /text-\[10px\] text-slate-300/);
  assert.match(page, /text-\[8px\] uppercase tracking-wide text-slate-300/);
});
