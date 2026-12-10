// FIX-veterinary-002 pin: the patient chart had no per-patient export —
// the shared Export menu exports the whole lens only — and the CSV export
// delivered no file (Review 3 FAILING, live 7b05948273, run 2026-12-05
// 14:48–14:50 ET). The cure adds an 'Export chart' button to the patient
// chart that downloads that single patient's record as JSON. (The
// whole-lens CSV leg was cleared separately in the premise-read: the
// harness proved the real veterinary provider + download route already
// build a CSV carrying a vaccinations column with the records in it.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/veterinary/PatientsPanel.tsx"),
  "utf8",
);

function exportChartBody() {
  const start = panel.indexOf("const exportChart");
  assert.notEqual(start, -1, "no exportChart function in the chart");
  // The function holds an object literal whose `};` would end a naive
  // slice early — bound it by the next function declaration instead.
  const end = panel.indexOf("const removeVisit", start);
  assert.notEqual(end, -1);
  return panel.slice(start, end);
}

test("the chart carries a per-patient Export control", () => {
  assert.match(panel, /aria-label=\{`Export chart for \$\{patient\.name\}`\}/);
  assert.match(panel, /<Download className="mr-1 inline h-3\.5 w-3\.5" \/> Export chart/);
  // type="button" so the export never submits the chart edit form.
  const btnStart = panel.indexOf("Export chart for");
  const btnOpen = panel.lastIndexOf("<button", btnStart);
  assert.match(panel.slice(btnOpen, btnStart), /type="button"/);
});

test("the exported record carries visits, vaccinations, and medications", () => {
  const body = exportChartBody();
  assert.match(body, /visits: patient\.visits/);
  assert.match(body, /vaccinations: patient\.vaccinations/);
  assert.match(body, /medications: meds \?\? \[\]/);
  assert.match(body, /name: patient\.name/);
});

test("the export downloads a dated per-patient JSON file", () => {
  const body = exportChartBody();
  assert.match(body, /downloadFile\(JSON\.stringify\(record, null, 2\), filename, 'application\/json'\)/);
  assert.match(body, /`veterinary-patient-\$\{slug\}-\$\{stamp\}\.json`/);
});

test("a visible confirmation follows the download", () => {
  const body = exportChartBody();
  assert.match(body, /setExportNotice\(`Chart exported as \$\{filename\} — check your downloads\.`\)/);
  assert.match(panel, /\{exportNotice && <p className="col-span-2 md:col-span-4 text-xs text-emerald-300">\{exportNotice\}<\/p>\}/);
});

test("the export never writes the chart (no save, no macro call)", () => {
  const body = exportChartBody();
  assert.doesNotMatch(body, /lensRun|patient-update|saveChart/);
});
