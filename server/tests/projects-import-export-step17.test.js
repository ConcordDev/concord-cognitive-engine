/**
 * Step 17 — import and export: issue CSV round-trips, Linear/Jira exports import, bad rows are
 * named, invoice PDF figures equal the on-screen totals, time CSV matches the ledger, .ics holds
 * due dates and sprints.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerProjects from "../domains/projects.js";
import registerConsulting from "../domains/consulting.js";
import { parseCsv, toCsv } from "../lib/csv-lite.js";

const map = new Map();
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const call = (d, n, p = {}) => map.get(`${d}.${n}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("csv-lite", () => {
  it("round-trips quotes, commas and newlines, and defuses formulas", () => {
    const csv = toCsv(["a", "b"], [["x, y", 'say "hi"\nnow'], ["=SUM(A1)", "-5"]]);
    const back = parseCsv(csv).rows;
    assert.deepEqual(back[1], ["x, y", 'say "hi"\nnow']);
    assert.equal(back[2][0], "'=SUM(A1)");
    assert.equal(back[2][1], "-5");
    assert.equal(parseCsv('a,"b').ok, false);
  });
});

describe("issue import and export", () => {
  before(() => {
    const reg = (d, n, fn) => map.set(`${d}.${n}`, fn);
    registerProjects(reg);
    registerConsulting(reg);
  });
  beforeEach(() => { globalThis._concordSTATE = {}; });
  let n = 0;
  const mkProject = () => { n += 1; return call("projects", "project-create", { name: `P${n}`, key: n === 1 ? "PX" : `PX${"ABCDEFGH"[n - 2] || "Z"}` }).result.project.id; };
  beforeEach(() => { n = 0; });

  it("round-trips 20 issues through export and import", () => {
    const pid = mkProject();
    for (let i = 1; i <= 20; i++) {
      call("projects", "task-create", {
        projectId: pid, title: `Issue ${i}${i % 5 === 0 ? ', with "quotes"' : ""}`, description: i % 4 === 0 ? "line one\nline two" : "",
        type: i % 3 === 0 ? "bug" : "task", priority: ["low", "medium", "high", "urgent"][i % 4], points: i % 6,
        labels: i % 2 ? ["ui"] : ["api", "perf"], dueDate: i % 7 === 0 ? "2027-01-15" : undefined, status: i % 8 === 0 ? "done" : "todo",
      });
    }
    const out = call("projects", "issues-export", { projectId: pid }).result;
    assert.equal(out.count, 20);
    const pid2 = mkProject();
    const r = call("projects", "issues-import", { projectId: pid2, csv: out.text });
    assert.equal(r.ok, true);
    assert.equal(r.result.created, 20);
    assert.deepEqual(r.result.skipped, []);
    const again = call("projects", "issues-export", { projectId: pid2 }).result;
    const strip = (t) => parseCsv(t).rows.map((row) => row.slice(1)); // refs differ, everything else must match
    assert.deepEqual(strip(again.text), strip(out.text));
  });

  it("reads a Jira export: summary, issue type, status words, story points", () => {
    const pid = mkProject();
    const csv = 'Summary,Issue Type,Status,Priority,Story Points,Labels\r\nFix login,Bug,In Progress,Highest,3,auth\r\nPlan Q1,Epic,To Do,Medium,,\r\n';
    const r = call("projects", "issues-import", { projectId: pid, csv });
    assert.equal(r.result.created, 2);
    const list = call("projects", "task-list", { projectId: pid }).result.tasks;
    const fix = list.find((t) => t.title === "Fix login");
    assert.deepEqual([fix.type, fix.status, fix.priority, fix.points, fix.labels], ["bug", "in_progress", "urgent", 3, ["auth"]]);
  });

  it("names bad rows, refuses a file with no title column, and writes nothing on refusal", () => {
    const pid = mkProject();
    const r = call("projects", "issues-import", { projectId: pid, csv: "Title,Status,Due date\nGood,Done,\n,Todo,\nBad status,Whenever,\nBad date,Todo,someday\n" });
    assert.equal(r.result.created, 1);
    assert.deepEqual(r.result.skipped.map((x) => x.row), [3, 4, 5]);
    assert.match(r.result.skipped[1].reason, /unknown status/);
    const none = call("projects", "issues-import", { projectId: pid, csv: "Foo,Bar\n1,2\n" });
    assert.equal(none.error, "no_title_column");
    assert.equal(call("projects", "issues-import", { projectId: pid, csv: 'Title\n"open' }).error, "csv_unreadable");
    assert.equal(call("projects", "task-list", { projectId: pid }).result.tasks.length, 1);
    assert.equal(call("projects", "issues-import", { projectId: "nope", csv: "Title\nx" }).error, "project not found");
  });

  it("a formula-looking title survives export as text, not as a formula", () => {
    const pid = mkProject();
    call("projects", "task-create", { projectId: pid, title: "=HYPERLINK(1)" });
    const out = call("projects", "issues-export", { projectId: pid }).result.text;
    assert.ok(out.includes("\"'=HYPERLINK(1)\""));
    const pid2 = mkProject();
    call("projects", "issues-import", { projectId: pid2, csv: out });
    assert.equal(call("projects", "task-list", { projectId: pid2 }).result.tasks[0].title, "=HYPERLINK(1)");
  });

  it("calendar file holds open due dates and sprints, not done issues", () => {
    const pid = mkProject();
    call("projects", "task-create", { projectId: pid, title: "Ship, then rest", dueDate: "2027-02-01" });
    call("projects", "task-create", { projectId: pid, title: "Done one", dueDate: "2027-02-02", status: "done" });
    call("projects", "sprint-create", { projectId: pid, name: "S1", startDate: "2027-01-01", endDate: "2027-01-14" });
    const ics = call("projects", "calendar-ics", { projectId: pid }).result;
    assert.equal(ics.count, 2);
    assert.match(ics.text, /DTSTART;VALUE=DATE:20270201/);
    assert.match(ics.text, /DTEND;VALUE=DATE:20270202/);
    assert.match(ics.text, /SUMMARY:PX-1 due: Ship\\, then rest/);
    assert.match(ics.text, /DTEND;VALUE=DATE:20270115/);
    assert.ok(!ics.text.includes("Done one"));
  });
});

describe("consulting files", () => {
  before(() => {
    const reg = (d, n, fn) => map.set(`${d}.${n}`, fn);
    registerProjects(reg);
    registerConsulting(reg);
  });
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("invoice PDF is a real PDF whose printed figures equal the invoice record", async () => {
    const eng = call("consulting", "engagement-create", { name: "Retainer", client: "Acme", rate: 85 }).result.engagement;
    call("consulting", "time-log", { engagementId: eng.id, hours: 0.01, note: "a" });
    call("consulting", "time-log", { engagementId: eng.id, hours: 2.6, note: "b" });
    const inv = call("consulting", "invoice-create", { engagementId: eng.id, taxRate: 0.0825 }).result.invoice;
    const r = await call("consulting", "invoice-pdf", { id: inv.id });
    assert.equal(r.ok, true);
    assert.equal(Buffer.from(r.result.base64, "base64").subarray(0, 5).toString(), "%PDF-");
    const shown = call("consulting", "invoice-list").result.invoices[0];
    assert.equal(r.result.printed.total, `$${shown.total.toFixed(2)}`);
    assert.equal(r.result.printed.subtotal, `$${shown.subtotal.toFixed(2)}`);
    assert.equal(r.result.printed.lines.length, shown.lineItems.length);
    assert.equal(r.result.total, shown.total);
    assert.equal((await call("consulting", "invoice-pdf", { id: "nope" })).error, "invoice not found");
  });

  it("proposal PDF renders; unknown proposal refused", async () => {
    const p = call("consulting", "proposal-create", { title: "Site rebuild", client: "Acme", value: 5000 }).result.proposal;
    call("consulting", "proposal-update-section", { id: p.id, key: p.sections[0].key, content: "We will rebuild it." });
    const r = await call("consulting", "proposal-pdf", { id: p.id });
    assert.equal(Buffer.from(r.result.base64, "base64").subarray(0, 5).toString(), "%PDF-");
    assert.equal((await call("consulting", "proposal-pdf", { id: "x" })).error, "proposal not found");
  });

  it("time CSV matches the engagement ledger to the cent and honours the engagement filter", () => {
    const a = call("consulting", "engagement-create", { name: "A", client: "Acme", rate: 85 }).result.engagement;
    const b = call("consulting", "engagement-create", { name: "B", client: "Beta", rate: 100 }).result.engagement;
    call("consulting", "time-log", { engagementId: a.id, hours: 0.01, date: "2026-12-01" });
    call("consulting", "time-log", { engagementId: a.id, hours: 1.5, date: "2026-12-02", note: "x, y" });
    call("consulting", "time-log", { engagementId: b.id, hours: 2, date: "2026-12-03" });
    const all = call("consulting", "time-export").result;
    assert.equal(all.count, 3);
    assert.equal(all.hours, 3.51);
    const rows = parseCsv(all.text).rows;
    assert.deepEqual(rows[1].slice(0, 6), ["Acme", "A", "2026-12-01", "0.01", "85", "0.85"]);
    assert.equal(rows[2][7], "x, y");
    const onlyB = call("consulting", "time-export", { engagementId: b.id }).result;
    assert.equal(onlyB.count, 1);
    assert.equal(call("consulting", "time-export", { engagementId: "nope" }).error, "engagement not found");
  });
});
