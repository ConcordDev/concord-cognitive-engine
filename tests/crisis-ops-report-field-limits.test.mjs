// FIX-crisis-ops-008 pin: the incident-report form's text fields carried
// no maxlength/counter (Review 3 FAILING, live 708345fb0c, run 2026-12-05
// 16:06–16:10 ET) — the operator could type past the limit and the submit
// silently truncated (location to 120, body to 4000). The title field
// already had maxLength={120} plus a counter past 90 chars; the cure
// gives the location input and the body textarea the same treatment,
// with limits matching the submit slices exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/crisis-ops/IncidentReportPanel.tsx"),
  "utf8",
);

function fieldBlock(ariaLabel) {
  const labelIdx = panel.indexOf(`aria-label="${ariaLabel}"`);
  assert.notEqual(labelIdx, -1, `no field with aria-label ${ariaLabel}`);
  const start = panel.lastIndexOf("<", labelIdx);
  // The element opens before its aria-label; take from the opening tag.
  const openStart = panel.lastIndexOf("<input", labelIdx) > panel.lastIndexOf("<textarea", labelIdx)
    ? panel.lastIndexOf("<input", labelIdx)
    : panel.lastIndexOf("<textarea", labelIdx);
  return panel.slice(openStart, panel.indexOf("/>", labelIdx) + 2);
}

test("title keeps maxLength 120 and its counter", () => {
  assert.match(fieldBlock("Report title"), /maxLength=\{120\}/);
  assert.match(panel, /\{title\.length > 90 && <span[^>]*>\{title\.length\}\/120<\/span>\}/);
});

test("location has maxLength 120 and a counter", () => {
  assert.match(fieldBlock("Location"), /maxLength=\{120\}/);
  assert.match(panel, /\{location\.length > 90 && <span[^>]*>\{location\.length\}\/120<\/span>\}/);
});

test("body has maxLength 4000 and a counter", () => {
  assert.match(fieldBlock("Report body"), /maxLength=\{4000\}/);
  assert.match(panel, /\{body\.length > 3000 && <span[^>]*>\{body\.length\}\/4000<\/span>\}/);
});

test("the limits match the submit slices exactly", () => {
  assert.match(panel, /title: title\.trim\(\)\.slice\(0, 120\)/);
  assert.match(panel, /location: location\.trim\(\)\.slice\(0, 120\)/);
  assert.match(panel, /body: body\.trim\(\)\.slice\(0, 4000\)/);
});
