// home-improvement-012 pin: after tracking a seasonal task, the row
// showed non-button text 'tracked' with no untrack control (Review 3
// SPLIT, dossier 6242, 2026-12-05) — restoration required deleting the
// created reminder in the list below. The cure adds an 'untrack' button
// to the tracked seasonal row calling the existing remove() path
// (maintenance-delete + loadList), which clears the derived state and
// restores the track button. No new server verb. The live behaviour
// (track, untrack, row returns to 'track') is Review 3's re-walk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/components/home-improvement/MaintenanceReminders.tsx"),
  "utf8",
);

function seasonalRow() {
  const start = page.indexOf("seasonal.suggestedTasks.map((t) => {");
  assert.notEqual(start, -1, "no seasonal suggestions render");
  const end = page.indexOf("/* Custom reminder form */", start);
  assert.notEqual(end, -1);
  return page.slice(start, end);
}

test("a tracked seasonal row offers an untrack button", () => {
  const row = seasonalRow();
  assert.match(row, /untrack/);
  assert.match(row, /aria-label=\{`Untrack \$\{t\}`\}/);
});

test("the untrack button calls the existing remove() with the matching reminder's id", () => {
  const row = seasonalRow();
  assert.match(row, /const trackedReminder = reminders\.find\(\(r\) => r\.task === t\);/);
  assert.match(row, /onClick=\{\(\) => remove\(trackedReminder\.id\)\}/);
  assert.match(row, /\{trackedReminder \? \(/);
});

test("the tracked state is still derived from the reminder list", () => {
  const row = seasonalRow();
  assert.match(row, /reminders\.find\(\(r\) => r\.task === t\)/);
  assert.match(row, /role="status"><CheckCircle2 className="w-3 h-3" \/> tracked<\/span>/);
});

test("no new server verb is introduced", () => {
  assert.doesNotMatch(page, /maintenance-untrack/);
  assert.doesNotMatch(page, /maintenance-remove/);
  // remove() still calls only the existing maintenance-delete.
  assert.match(page, /lensRun\(DOMAIN, 'maintenance-delete', \{ id \}\)/);
});

test("the untracked row still offers the track button", () => {
  const row = seasonalRow();
  assert.match(row, /onClick=\{\(\) => add\(t, seasonal\.season\)\}/);
  assert.match(row, /<Plus className="w-3 h-3" \/> track/);
});
