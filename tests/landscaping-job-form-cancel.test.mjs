// FIX-landscaping-003 pin: the job form had no Cancel/back-out control and
// Escape did not clear it (Review 3 FAILING, dossier 6389, live 95687a6b,
// run 2026-12-07 00:23–00:24 ET). An unsaved title could only be discarded
// by leaving the Jobs view or reloading. The cure adds a Cancel button next
// to Schedule job plus an Escape handler on the form panel; both reset every
// field to its default without persisting anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const board = readFileSync(
  path.join(root, "concord-frontend/components/landscaping/JobDispatchBoard.tsx"),
  "utf8",
);

test("the schedule form carries a Cancel control wired to clearForm", () => {
  assert.match(board, /<button[^>]*onClick=\{clearForm\}[^>]*>/);
  assert.match(board, />\s*Cancel\s*</);
});

test("Cancel is off while the form is pristine, like Schedule is off without a title", () => {
  assert.match(board, /onClick=\{clearForm\}\s*\n?\s*disabled=\{!formDirty \|\| busy\}/);
  assert.match(board, /onClick=\{scheduleJob\} disabled=\{!title\.trim\(\) \|\| busy\}/);
});

test("clearForm resets every field to its default and clears the error", () => {
  const start = board.indexOf("const clearForm = useCallback(() => {");
  assert.notEqual(start, -1);
  const end = board.indexOf("}, []);", start);
  const body = board.slice(start, end);
  assert.match(body, /setTitle\(''\)/);
  assert.match(body, /setClient\(''\)/);
  assert.match(body, /setAddress\(''\)/);
  assert.match(body, /setCrew\(''\)/);
  assert.match(body, /setBedId\(''\)/);
  assert.match(body, /setDate\(calendarDateKey\(\)\)/);
  assert.match(body, /setStartHour\('8'\)/);
  assert.match(body, /setDurationHours\('2'\)/);
  assert.match(body, /setNotes\(''\)/);
  assert.match(body, /setErr\(null\)/);
});

test("Escape on the form panel clears the form when dirty and lets the key through when pristine", () => {
  assert.match(board, /onKeyDown=\{\(e\) => \{/);
  assert.match(board, /if \(e\.key === 'Escape' && formDirty\) \{ e\.preventDefault\(\); clearForm\(\); \}/);
});

test("Cancel persists nothing and the schedule path is untouched", () => {
  const start = board.indexOf("const clearForm = useCallback(() => {");
  assert.notEqual(start, -1);
  const end = board.indexOf("}, []);", start);
  const body = board.slice(start, end);
  assert.doesNotMatch(body, /lensRun/);
  assert.doesNotMatch(body, /job-schedule/);
  assert.match(board, /const scheduleJob = async \(\) => \{/);
  assert.match(board, /lensRun\('landscaping', 'job-schedule'/);
});
