/**
 * Time on issues: an issue timer or manual entry becomes a consulting time entry on the project's
 * engagement, tagged with the issue key. Without an engagement it says why.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerProjects from "../domains/projects.js";
import registerConsulting from "../domains/consulting.js";

const map = new Map();
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const call = (d, n, p = {}) => map.get(`${d}.${n}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("time on issues", () => {
  before(() => {
    const reg = (d, n, fn) => map.set(`${d}.${n}`, fn);
    registerProjects(reg);
    registerConsulting(reg);
  });
  beforeEach(() => { globalThis._concordSTATE = {}; });

  function setup() {
    const pid = call("projects", "project-create", { name: "Rebuild", key: "RB", newEngagement: { client: "Acme", rate: 100 } }).result.project.id;
    const task = call("projects", "task-create", { projectId: pid, title: "Wire the form" }).result.task;
    return { pid, task };
  }

  it("a manual entry lands on the engagement with the issue key", () => {
    const { task } = setup();
    const r = call("projects", "task-log-time", { taskId: task.id, hours: 1.5, note: "pairing" });
    assert.equal(r.ok, true);
    const eng = call("consulting", "engagement-list").result.engagements[0];
    assert.equal(eng.timeEntries.length, 1);
    assert.equal(eng.timeEntries[0].issueRef, task.ref);
    assert.equal(eng.loggedHours, 1.5);
    assert.equal(eng.unbilled, 150);
  });

  it("an issue timer stops into an entry tagged with the issue", () => {
    const { task } = setup();
    assert.equal(call("projects", "task-timer-start", { taskId: task.id }).ok, true);
    assert.equal(call("projects", "task-timer-start", { taskId: task.id }).error, "timer already running");
    globalThis._concordSTATE.consultingLens.timers.get("u1").startedAt = Date.now() - 1800000;
    const stop = call("consulting", "timer-stop");
    assert.equal(stop.ok, true);
    assert.equal(stop.result.entry.issueRef, task.ref);
    assert.equal(stop.result.entry.hours, 0.5);
  });

  it("refuses with a reason when the project has no engagement, and on bad hours", () => {
    const pid = call("projects", "project-create", { name: "Solo" }).result.project.id;
    const task = call("projects", "task-create", { projectId: pid, title: "x" }).result.task;
    const r = call("projects", "task-log-time", { taskId: task.id, hours: 1 });
    assert.equal(r.error, "no_engagement");
    assert.match(r.message, /Link this project to a client engagement/);
    const { task: t2 } = setup();
    assert.equal(call("projects", "task-log-time", { taskId: t2.id, hours: 0 }).ok, false);
    assert.equal(call("projects", "task-log-time", { taskId: t2.id, hours: 25 }).ok, false);
  });
});
