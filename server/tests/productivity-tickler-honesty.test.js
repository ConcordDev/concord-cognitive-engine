// Tickler File honesty pins — recurrence civil-date math, parse preview,
// counts reconcile, no streak/karma in tickler surface, goals recorded
// progress, export/import dedupe, isolation.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerProductivityActions from "../domains/productivity.js";
import { collectLensExport } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`productivity.${name}`);
  assert.ok(fn, `productivity.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerProductivityActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };

describe("tickler recurrence civil dates", () => {
  it("monthly Jan 31 clamps to Feb 28, anchor returns Mar 31", () => {
    const t = call("tickler-add", A, { content: "Rent slip", dueDate: "2026-01-31", recurring: "monthly" }).result.task;
    const c1 = call("task-complete", A, { id: t.id });
    assert.equal(c1.result.spawned.dueDate, "2026-02-28");
    const c2 = call("task-complete", A, { id: c1.result.spawned.id });
    assert.equal(c2.result.spawned.dueDate, "2026-03-31", "anchor day preserved, not Mar 28");
  });
  it("yearly Feb 29 clamps Feb 28 and returns leap year", () => {
    const t = call("tickler-add", A, { content: "Leap", dueDate: "2024-02-29", recurring: "yearly" }).result.task;
    let cur = t; const dates = [];
    for (let i = 0; i < 4; i++) { const c = call("task-complete", A, { id: cur.id }); cur = c.result.spawned; dates.push(cur.dueDate); }
    assert.deepEqual(dates, ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  });
  it("monthly last Tuesday computes the real last Tuesday", () => {
    // 2026-09-29 is last Tue of Sep 2026; next is 2026-10-27.
    const t = call("tickler-add", A, { content: "File expenses", dueDate: "2026-09-29", recurring: "monthly_last_tuesday" }).result.task;
    const c = call("task-complete", A, { id: t.id });
    assert.equal(c.result.spawned.dueDate, "2026-10-27");
    assert.equal(c.result.nextDue, "2026-10-27");
  });
  it("weekday skips weekend; every_3_days crosses DST civilly", () => {
    const fri = call("tickler-add", A, { content: "Weekday", dueDate: "2026-03-06", recurring: "weekday" }).result.task; // Fri
    assert.equal(call("task-complete", A, { id: fri.id }).result.spawned.dueDate, "2026-03-09");
    const dst = call("tickler-add", A, { content: "DST", dueDate: "2026-03-07", recurring: "every_3_days" }).result.task;
    assert.equal(call("task-complete", A, { id: dst.id }).result.spawned.dueDate, "2026-03-10");
  });
  it("a typed repeat with no date starts on its first real day and can be filed", () => {
    const first = (text, today) => call("tickler-parse", A, { text, today }).result.parsed.dueDate;
    assert.equal(first("Water plants every weekday 9am", "2026-12-31"), "2026-12-31"); // Thursday
    assert.equal(first("Water plants every weekday 9am", "2027-01-02"), "2027-01-04"); // Saturday -> Monday
    assert.equal(first("Stretch every day", "2027-01-02"), "2027-01-02");
    assert.equal(first("Expenses monthly last tuesday", "2026-12-28"), "2026-12-29");
    assert.equal(first("Expenses monthly last tuesday", "2026-12-30"), "2027-01-26");
    assert.equal(first("Expenses monthly last tuesday", "2027-01-31"), "2027-02-23");
    assert.equal(first("Email Sam tomorrow every week", "2026-12-31"), "2027-01-01");
    assert.equal(first("Buy milk", "2026-12-31"), null);
    const p = call("tickler-parse", A, { text: "Water plants every weekday 9am", today: "2026-12-31" }).result.parsed;
    assert.equal(call("tickler-add", A, { ...p, today: "2026-12-31" }).result.task.dueDate, "2026-12-31");
  });

  it("invalid due date and recurring without due date refused", () => {
    assert.equal(call("tickler-add", A, { content: "X", dueDate: "2026-02-30" }).ok, false);
    assert.equal(call("tickler-add", A, { content: "X", recurring: "weekly" }).ok, false);
    assert.equal(call("tickler-add", A, { content: "X", dueDate: "2026-03-01", priority: 9 }).ok, false);
  });
});

describe("tickler parse preview", () => {
  it("preview uses viewer today, creates nothing, assignee never guessed", () => {
    const p = call("tickler-parse", A, { text: "Email Sam tomorrow at 9 #work @urgent p2 every week", today: "2026-12-23", timezone: "America/New_York" });
    assert.equal(p.ok, true);
    assert.equal(p.result.parsed.dueDate, "2026-12-24");
    assert.equal(p.result.parsed.dueTime, "09:00");
    assert.equal(p.result.parsed.projectName, "work");
    assert.deepEqual(p.result.parsed.labels, ["urgent"]);
    assert.equal(p.result.parsed.assigneeId, null);
    assert.equal(p.result.parsed.recurring, "weekly");
    assert.equal(p.result.created, false);
    assert.equal(call("task-list", A, { includeDone: true }).result.count, 0, "preview saved nothing");
    assert.equal(call("project-list", A, {}).result.count, 0, "preview created no project");
  });
  it("weekday name resolves from viewer today; invalid date flagged", () => {
    const p = call("tickler-parse", A, { text: "Call Friday", today: "2026-12-23" }); // Wed
    assert.equal(p.result.parsed.dueDate, "2026-12-25");
    const bad = call("tickler-parse", A, { text: "Thing 2026-99-99", today: "2026-12-23" });
    assert.equal(bad.result.parsed.invalidDate, "2026-99-99");
    assert.equal(bad.result.parsed.dueDate, null);
  });
  it("confirm creates project only when explicitly confirmed", () => {
    const no = call("tickler-add", A, { content: "Slip", dueDate: "2026-12-24", projectName: "work" });
    assert.equal(no.result.task.projectId, null);
    assert.equal(call("project-list", A, {}).result.count, 0);
    const yes = call("tickler-add", A, { content: "Slip 2", dueDate: "2026-12-24", projectName: "work", createProject: true });
    assert.ok(yes.result.task.projectId);
    assert.equal(call("project-list", A, {}).result.count, 1);
  });
});

describe("tickler board counts", () => {
  it("31 tabs, today folder = due today + carried, done separate", () => {
    call("tickler-add", A, { content: "Carried", dueDate: "2026-12-22" });
    call("tickler-add", A, { content: "Today one", dueDate: "2026-12-23" });
    const done = call("tickler-add", A, { content: "Done today", dueDate: "2026-12-23" }).result.task;
    call("task-complete", A, { id: done.id, today: "2026-12-23" });
    call("tickler-add", A, { content: "Later", dueDate: "2026-12-31" });
    call("tickler-add", A, { content: "No date" });
    const b = call("tickler-board", A, { today: "2026-12-23", timezone: "America/New_York" }).result;
    assert.equal(b.dayTabs.length, 31);
    assert.equal(b.dayTabs[22].count, 1, "tab 23 open slips due that day");
    assert.equal(b.dayTabs[30].count, 1);
    assert.equal(b.today.dueToday, 1);
    assert.equal(b.today.carriedOver, 1);
    assert.equal(b.today.openSlips, 2);
    assert.equal(b.today.doneToday, 1);
    assert.equal(b.today.slips.length, 2);
    assert.equal(b.counts.open, 4);
    assert.equal(b.counts.noDate, 1);
    assert.equal(b.monthTabs.length, 12);
    assert.equal(JSON.stringify(b).includes("streak"), false);
    assert.equal(JSON.stringify(b).includes("karma"), false);
  });
  it("isolation: B sees none of A", () => {
    call("tickler-add", A, { content: "Private slip", dueDate: "2026-12-23" });
    const b = call("tickler-board", B, { today: "2026-12-23" }).result;
    assert.equal(b.counts.open, 0);
    assert.equal(call("tickler-export", B, {}).result.tasks.length, 0);
  });
});

describe("habits/goals/focus honesty", () => {
  it("habit list has dots + totals, no streak; future checkin refused", () => {
    const h = call("habit-create", A, { name: "Morning page" }).result.habit;
    call("habit-checkin", A, { id: h.id, date: "2026-12-22", today: "2026-12-23" });
    const future = call("habit-checkin", A, { id: h.id, date: "2026-12-24", today: "2026-12-23" });
    assert.equal(future.ok, false);
    const list = call("tickler-habits", A, { today: "2026-12-23" }).result.habits;
    assert.equal(list[0].last14.length, 14);
    assert.equal(list[0].last14[12].done, true);
    assert.equal(list[0].totalCheckins, 1);
    assert.equal("streak" in list[0], false);
  });
  it("goal progress only from recorded milestones/linked tasks", () => {
    const t = call("tickler-add", A, { content: "Linked", dueDate: "2026-12-23" }).result.task;
    const g = call("goal-create", A, { title: "Finish plan", milestones: ["Draft", "Review"], linkedTaskIds: [t.id] }).result.goal;
    assert.equal(g.progress.done, 0); assert.equal(g.progress.total, 3);
    call("goal-milestone-toggle", A, { id: g.id, milestoneId: g.milestones[0].id });
    call("task-complete", A, { id: t.id });
    const list = call("goal-list", A, {}).result.goals;
    assert.equal(list[0].progress.done, 2);
    assert.equal(list[0].progress.total, 3);
    assert.match(list[0].progress.basis, /milestone/);
    assert.equal(call("goal-create", B, { title: "x" }).ok, true);
    assert.equal(call("goal-list", B, {}).result.goals.length, 1, "B only own goal");
  });
  it("focus logs actual elapsed seconds, no invented 25, no score", () => {
    const bad = call("focus-log-elapsed", A, { seconds: 0, today: "2026-12-23" });
    assert.equal(bad.ok, false);
    const s = call("focus-log-elapsed", A, { seconds: 754, today: "2026-12-23" }).result.session;
    assert.equal(s.durationSec, 754);
    assert.equal(s.date, "2026-12-23");
    const stats = call("tickler-focus-stats", A, { today: "2026-12-23" }).result;
    assert.equal(stats.todaySeconds, 754);
    assert.equal(JSON.stringify(stats).includes("score"), false);
  });
});

describe("export/import + calendar reminder", () => {
  it("export provenance; import dedupes and rejects with reasons", () => {
    call("tickler-add", A, { content: "Export me", dueDate: "2026-12-24", labels: ["x"] });
    const ex = call("tickler-export", A, {}).result;
    assert.equal(ex.tasks.length, 1);
    assert.match(ex.provenance, /recorded/);
    const imp = call("tickler-import", A, { tasks: [
      { content: "Export me", dueDate: "2026-12-24" },
      { content: "New slip", dueDate: "2026-12-25" },
      { content: "", dueDate: "2026-12-25" },
      { content: "Bad date", dueDate: "2026-13-01" },
    ] }).result;
    assert.equal(imp.added, 1); assert.equal(imp.duplicates, 1); assert.equal(imp.rejected.length, 2);
  });
  it("calendar reminder dispatch dedupes; absent dispatch is honest record-only", async () => {
    const t = call("tickler-add", A, { content: "Remind", dueDate: "2026-12-24", dueTime: "09:00" }).result.task;
    const noDispatch = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    assert.equal(noDispatch.result.calendarConfirmed, false);
    assert.match(noDispatch.result.note, /not sent|record/i);
    let creates = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { creates += 1; return { ok: true, result: { event: { id: "ev1" } } }; }]]);
    const first = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    const second = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    assert.equal(first.result.calendarConfirmed, true);
    assert.equal(second.result.deduped, true);
    assert.equal(creates, 1);
  });
});

describe("standing checks (Figma refine 3/50)", () => {
  it("tickler-update is atomic: refused update changes nothing", () => {
    const t = call("tickler-add", A, { content: "Original", dueDate: "2026-12-24", priority: 3 }).result.task;
    const bad = call("tickler-update", A, { id: t.id, content: "Changed", notes: "n", priority: 1, dueDate: "2026-12-25", dueTime: "99:99" });
    assert.equal(bad.ok, false);
    const bad2 = call("tickler-update", A, { id: t.id, content: "Changed2", recurring: "bogus-pattern" });
    assert.equal(bad2.ok, false);
    const after = call("tickler-board", A, { today: "2026-12-24" }).result.today.slips[0];
    assert.equal(after.content, "Original");
    assert.equal(after.priority, 3);
    assert.equal(after.dueDate, "2026-12-24");
    assert.equal(after.notes || "", "");
  });
  it("generic shell export: own rows once, masked ids, other user absent", async () => {
    const t = call("tickler-add", A, { content: "Own slip", dueDate: "2026-12-24", projectName: "Proj", createProject: true }).result.task;
    call("tickler-add", B, { content: "Other slip", dueDate: "2026-12-24" });
    call("task-assign", A, { taskId: t.id, assigneeId: "user_secret_assignee" });
    call("task-comment-add", A, { taskId: t.id, body: "own comment" });
    const proj = call("project-list", A, {}).result.projects[0];
    call("project-share", A, { projectId: proj.id, collaboratorId: "user_secret_collab", role: "viewer" });
    call("reminder-add", A, { taskId: t.id, remindAt: "2026-12-24T09:00", timeZone: "America/New_York" });
    call("habit-create", A, { name: "Own habit" });
    call("goal-create", A, { title: "Own goal", milestones: ["M1"] });
    call("focus-log-elapsed", A, { seconds: 60, today: "2026-12-24" });
    call("label-create", A, { name: "own-label" });
    call("filter-save", A, { name: "Own filter", query: { label: "own-label" } });
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => ({ ok: true, result: { event: { id: "ev-export" } } })]]);
    await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    const runMacro = async (domain, action) => action === "list" && domain === "lens"
      ? { ok: true, artifacts: [] } : { ok: true, dtus: [] };
    const out = await collectLensExport({ runMacro, domain: "productivity", ctx: A });
    assert.equal(out.ok, true);
    const blob = JSON.stringify(out.artifacts);
    assert.equal(out.artifacts.filter((r) => r.title === "Own slip").length, 1, "own slip exactly once");
    assert.ok(!blob.includes("Other slip"), "other user absent");
    assert.ok(!blob.includes("user_secret_assignee"), "assignee id masked");
    assert.ok(!blob.includes("user_secret_collab"), "collaborator id masked");
    assert.ok(!blob.includes('"authorId"'), "comment author id masked");
    for (const type of ["task", "project", "label", "habit", "focus-session", "goal", "reminder", "saved-filter", "calendar-reminder", "project-share"]) {
      assert.ok(out.artifacts.some((r) => r.type === type), `export carries ${type}`);
    }
  });
  it("cross-user tickler update/delete refused; missed reminder seen flow own-only", async () => {
    const t = call("tickler-add", A, { content: "Mine", dueDate: "2026-12-24" }).result.task;
    assert.equal(call("tickler-update", B, { id: t.id, content: "Hijack" }).ok, false);
    assert.equal((await call("task-delete", B, { id: t.id })).ok, false);
    const rem = call("reminder-add", A, { taskId: t.id, remindAt: "2020-01-01T09:00" }).result.reminder;
    call("reminders-due", A, { markFired: true });
    const missed = call("reminders-missed", A, {}).result;
    assert.equal(missed.count, 1);
    assert.equal(call("reminders-missed", B, {}).result.count, 0);
    call("reminders-seen", B, { ids: [rem.id] });
    assert.equal(call("reminders-missed", A, {}).result.count, 1, "B cannot mark A seen");
    call("reminders-seen", A, { ids: [rem.id] });
    assert.equal(call("reminders-missed", A, {}).result.count, 0);
  });
});

// ── AUDIT-1 pass 2 (SEND BACK P2x4 P3x3) ─────────────────────────────
const USERS2 = [
  { id: "user_a", username: "ada", display_name: "Ada Lovelace" },
  { id: "user_b", username: "bea", display_name: "Bea Knower" },
];
function stubDb2() {
  const cols = ["id", "username", "display_name"].map((name) => ({ name }));
  const match = (sql, v) => {
    const where = sql.slice(sql.indexOf("WHERE"));
    if (where.includes("id =")) return USERS2.filter((u) => u.id === v);
    if (where.includes("display_name")) return USERS2.filter((u) => u.display_name.toLowerCase() === String(v).toLowerCase());
    if (where.includes("username")) return USERS2.filter((u) => u.username.toLowerCase() === String(v).toLowerCase());
    return [];
  };
  return { prepare(sql) {
    if (sql.startsWith("PRAGMA")) return { all: () => cols, get: () => null };
    return { get: (v) => match(sql, v)[0] || null, all: (v) => match(sql, v) };
  } };
}
const A_DB = { actor: { userId: "user_a" }, userId: "user_a", db: stubDb2() };

describe("AUDIT-1 P2-1 legacy macros validate-then-mutate", () => {
  it("refused legacy task-update changes nothing", () => {
    const t = call("tickler-add", A, { content: "Original", dueDate: "2026-12-24", priority: 3, labels: ["keep"] }).result.task;
    const bad = call("task-update", A, { id: t.id, content: "Changed", priority: 1, dueDate: "2026-99-99", projectId: "nonexistent", recurring: "bogus", labels: ["lost"] });
    assert.equal(bad.ok, false);
    const after = call("task-detail", A, { id: t.id }).result.task;
    assert.equal(after.content, "Original");
    assert.equal(after.dueDate, "2026-12-24");
    assert.equal(after.projectId, null);
    assert.equal(after.recurring, null);
    assert.equal(after.priority, 3);
    assert.deepEqual(after.labels, ["keep"]);
    assert.equal(call("task-update", A, { id: t.id, content: "  " }).ok, false, "blank content refused");
    assert.equal(call("task-update", A, { id: t.id, priority: 9 }).ok, false, "priority out of 1-4 refused");
    assert.equal(call("task-detail", A, { id: t.id }).result.task.content, "Original");
  });
  it("task-add refuses invalid date/recurring/project/priority/assignee; valid assignee resolves", () => {
    assert.equal(call("task-add", A, { content: "X", dueDate: "2026-99-99" }).ok, false);
    assert.equal(call("task-add", A, { content: "X", dueDate: "2026-12-24", recurring: "bogus" }).ok, false);
    assert.equal(call("task-add", A, { content: "X", projectId: "nonexistent" }).ok, false);
    assert.equal(call("task-add", A, { content: "X", priority: 9 }).ok, false);
    assert.equal(call("task-add", A_DB, { content: "X", assigneeId: "ghost-person" }).ok, false, "assignee through resolvePerson");
    assert.equal(call("task-list", A, { includeDone: true }).result.count, 0, "refused adds stored nothing");
    const good = call("task-add", A_DB, { content: "For Bea", assigneeId: "@bea" });
    assert.equal(good.ok, true);
    assert.equal(good.result.task.assigneeId, "user_b");
    assert.equal(good.result.task.assigneeName, "Bea Knower");
    const ghostUpdate = call("task-update", A_DB, { id: good.result.task.id, content: "Changed", assigneeId: "ghost-person" });
    assert.equal(ghostUpdate.ok, false);
    assert.equal(call("task-detail", A, { id: good.result.task.id }).result.task.content, "For Bea", "refused assignee update atomic");
  });
  it("subtask add/update refuse impossible dates atomically", () => {
    const t = call("task-add", A, { content: "Parent" }).result.task;
    assert.equal(call("subtask-add", A, { taskId: t.id, content: "Bad", dueDate: "2026-99-99" }).ok, false);
    assert.equal(call("task-detail", A, { id: t.id }).result.task.subtasks.length, 0);
    const sub = call("subtask-add", A, { taskId: t.id, content: "Step", dueDate: "2026-12-24" }).result.subtask;
    const bad = call("subtask-update", A, { taskId: t.id, id: sub.id, content: "Changed", dueDate: "2026-02-30" });
    assert.equal(bad.ok, false);
    const after = call("task-detail", A, { id: t.id }).result.task.subtasks[0];
    assert.equal(after.content, "Step");
    assert.equal(after.dueDate, "2026-12-24");
  });
});

describe("AUDIT-1 P2-2 double-complete idempotent", () => {
  it("complete x2 spawns exactly one; reopen keeps spawn; re-complete dedupes", () => {
    const t = call("tickler-add", A, { content: "Weekly", dueDate: "2026-12-24", recurring: "weekly" }).result.task;
    const c1 = call("task-complete", A, { id: t.id, today: "2026-12-24" });
    assert.ok(c1.result.spawned);
    const completedAt = c1.result.task.completedAt;
    const c2 = call("task-complete", A, { id: t.id, today: "2026-12-24" });
    assert.equal(c2.ok, true);
    assert.equal(c2.result.alreadyDone, true);
    assert.equal(c2.result.deduped, true);
    assert.equal(c2.result.spawned.id, c1.result.spawned.id, "same spawned slip, not a duplicate");
    assert.equal(c2.result.task.completedAt, completedAt, "completedAt unchanged");
    assert.equal(call("task-list", A, { includeDone: true }).result.count, 2, "exactly 2 records");
    const reopened = call("task-complete", A, { id: t.id, reopen: true });
    assert.equal(reopened.result.task.done, false);
    assert.equal(reopened.result.spawnedKept.id, c1.result.spawned.id, "reopen names the kept next slip");
    const c3 = call("task-complete", A, { id: t.id, today: "2026-12-24" });
    assert.equal(c3.result.spawned.id, c1.result.spawned.id, "re-complete after reopen spawns no second next slip");
    assert.equal(call("task-list", A, { includeDone: true }).result.count, 2);
    const board = call("tickler-board", A, { today: "2026-12-24" }).result;
    assert.equal(board.today.doneToday, 1);
    assert.equal(board.counts.open, 1, "counts reconcile: 1 open spawned + 1 done");
  });
});

describe("AUDIT-1 P2-3 calendar reminder lifecycle exactly one event", () => {
  it("date move + tz change update the same event; delete removes it", async () => {
    const calls = { create: [], update: [], del: [] };
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { calls.create.push(p); return { ok: true, result: { event: { id: "ev1" } } }; }],
      ["calendar.events-update", async (_c, _a, p) => { calls.update.push(p); return { ok: true, result: { event: { id: p.id } } }; }],
      ["calendar.events-delete", async (_c, _a, p) => { calls.del.push(p); return { ok: true, result: { deleted: true } }; }],
    ]);
    const t = call("tickler-add", A, { content: "Move me", dueDate: "2026-12-24", dueTime: "09:00" }).result.task;
    const first = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    assert.equal(first.result.calendarConfirmed, true);
    assert.equal(calls.create.length, 1);
    call("tickler-update", A, { id: t.id, dueDate: "2026-12-28" });
    const moved = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "America/New_York" });
    assert.equal(moved.result.moved, true);
    assert.equal(calls.create.length, 1, "move creates no second event");
    assert.equal(calls.update.length, 1);
    assert.equal(calls.update[0].id, "ev1");
    assert.match(calls.update[0].start, /^2026-12-28/);
    const tz = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "Asia/Tokyo" });
    assert.notEqual(tz.result.deduped, true, "tz-only change not deduped to stale zone");
    assert.equal(tz.result.moved, true);
    assert.equal(calls.create.length, 1);
    assert.equal(calls.update.length, 2);
    assert.equal(calls.update[1].tz, "Asia/Tokyo");
    const again = await call("tickler-calendar-reminder", A, { taskId: t.id, timezone: "Asia/Tokyo" });
    assert.equal(again.result.deduped, true);
    assert.equal(calls.update.length, 2);
    const removed = await call("task-delete", A, { id: t.id });
    assert.equal(removed.ok, true);
    assert.equal(calls.del.length, 1, "slip delete removes its Calendar event");
    assert.equal(calls.del[0].id, "ev1");
    assert.equal(removed.result.calendarEventRemoved, true);
  });
});

describe("AUDIT-1 P2-4 impossible reminder/board dates refuse, never roll over/throw", () => {
  it("reminder-add validates real date + HH:MM with and without zone", () => {
    assert.equal(call("reminder-add", A, { remindAt: "2026-02-30T25:99", timeZone: "America/New_York" }).ok, false);
    assert.equal(call("reminder-add", A, { remindAt: "2026-99-99T99:99" }).ok, false);
    assert.equal(call("reminder-add", A, { remindAt: "2026-12-24T24:00" }).ok, false);
    assert.equal(call("reminder-add", A, { remindAt: "2026-02-30" }).ok, false);
    assert.equal(call("reminder-list", A, {}).result.count, 0, "nothing stored");
    const good = call("reminder-add", A, { remindAt: "2026-12-24T09:00", timeZone: "America/New_York" });
    assert.equal(good.ok, true);
    assert.equal(good.result.reminder.fireAtUtc, "2026-12-24T14:00");
  });
  it("tickler-board with impossible today falls back, never throws", () => {
    call("tickler-add", A, { content: "Slip", dueDate: "2026-12-24" });
    const b = call("tickler-board", A, { today: "2026-99-99" });
    assert.equal(b.ok, true);
    assert.notEqual(b.result.today.date, "2026-99-99");
    assert.equal(b.result.dayTabs.length, 31);
    assert.equal(call("today-view", A, { today: "2026-99-99" }).ok, true);
    assert.equal(call("upcoming-view", A, { today: "2026-02-30" }).ok, true);
  });
  it("done-today slips are listed on the board and reopenable (P3-3)", () => {
    const t = call("tickler-add", A, { content: "Done slip", dueDate: "2026-12-24" }).result.task;
    call("task-complete", A, { id: t.id, today: "2026-12-24" });
    const b = call("tickler-board", A, { today: "2026-12-24" }).result;
    assert.equal(b.today.doneToday, 1);
    assert.equal(b.today.doneSlips.length, 1);
    assert.equal(b.today.doneSlips[0].content, "Done slip");
    call("task-complete", A, { id: t.id, reopen: true });
    const b2 = call("tickler-board", A, { today: "2026-12-24" }).result;
    assert.equal(b2.today.doneToday, 0);
    assert.equal(b2.today.slips.some((x) => x.id === t.id), true, "reopened slip back in today folder");
  });
});
