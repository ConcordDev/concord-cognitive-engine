// Home step 8 (dossier 3, 15): one house-jobs store, whole-day dates, idempotent import from Household.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

test("import is idempotent and list uses whole days", async () => {
  const ctx = await depthCtx("home-s8");
  const items = [
    { name: "TEST Service furnace", area: "Basement", dueDate: "2026-12-20", season: "Fall" },
    { name: "TEST Clean gutters", dueDate: "2026-12-10" },
  ];
  const a = await lensRun("home-improvement", "maintenance-import", { params: { items } }, ctx);
  assert.equal(a.result.imported, 2);
  const b = await lensRun("home-improvement", "maintenance-import", { params: { items: [{ name: "test service FURNACE" }] } }, ctx);
  assert.equal(b.result.imported, 0);
  const l = await lensRun("home-improvement", "maintenance-list", { params: { today: "2026-12-17" } }, ctx);
  const f = l.result.reminders.find((r) => r.task === "TEST Service furnace");
  const g = l.result.reminders.find((r) => r.task === "TEST Clean gutters");
  assert.equal(f.daysUntil, 3);
  assert.equal(f.overdue, false);
  assert.equal(g.daysUntil, -7);
  assert.equal(g.overdue, true);
});

test("marking done moves the due date by the interval", async () => {
  const ctx = await depthCtx("home-s8b");
  await lensRun("home-improvement", "maintenance-import", { params: { items: [{ name: "TEST Smoke alarms", dueDate: "2026-12-01", intervalDays: 30 }] } }, ctx);
  const l = await lensRun("home-improvement", "maintenance-list", { params: { today: "2026-12-17" } }, ctx);
  const r = l.result.reminders.find((x) => x.task === "TEST Smoke alarms");
  const d = await lensRun("home-improvement", "maintenance-complete", { params: { id: r.id, today: "2026-12-17" } }, ctx);
  assert.equal(d.result.reminder.dueDate, "2027-01-16");
  assert.equal(d.result.reminder.lastDone, "2026-12-17");
});
