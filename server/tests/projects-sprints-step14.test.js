/**
 * Step 14 — sprints and sub-issues: a sprint lists its issues, completing carries open issues to a
 * chosen sprint (or the backlog), and finishing a parent with open sub-issues says so.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerProjects from "../domains/projects.js";

const map = new Map();
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const call = (n, p = {}) => map.get(`projects.${n}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("sprints and sub-issues", () => {
  let pid;
  before(() => registerProjects((d, n, fn) => map.set(`${d}.${n}`, fn)));
  beforeEach(() => {
    globalThis._concordSTATE = {};
    pid = call("project-create", { name: "P" }).result.project.id;
  });
  const task = (title, extra = {}) => call("task-create", { projectId: pid, title, ...extra }).result.task;

  it("sprint-list expands to its issues with points", () => {
    const sp = call("sprint-create", { projectId: pid, name: "S1" }).result.sprint;
    const a = task("A", { sprintId: sp.id, points: 3 });
    task("B");
    const listed = call("sprint-list", { projectId: pid }).result.sprints[0];
    assert.equal(listed.issues.length, 1);
    assert.equal(listed.issues[0].id, a.id);
    assert.equal(listed.issues[0].points, 3);
    assert.equal(listed.totalPoints, 3);
  });

  it("completing with carryTo moves only the open issues to the next sprint", () => {
    const s1 = call("sprint-create", { projectId: pid, name: "S1" }).result.sprint;
    const s2 = call("sprint-create", { projectId: pid, name: "S2" }).result.sprint;
    const done = task("done one", { sprintId: s1.id });
    const open = task("open one", { sprintId: s1.id });
    call("task-move-status", { id: done.id, status: "done" });
    const r = call("sprint-complete", { id: s1.id, carryTo: s2.id });
    assert.equal(r.result.carriedOver, 1);
    assert.equal(r.result.receipt.carriedTo, "S2");
    const after = call("sprint-list", { projectId: pid }).result.sprints;
    const n2 = after.find((x) => x.id === s2.id);
    assert.deepEqual(n2.issues.map((i) => i.id), [open.id]);
    assert.deepEqual(after.find((x) => x.id === s1.id).issues.map((i) => i.id), [done.id]);
  });

  it("carryTo naming a missing or completed sprint refuses and completes nothing", () => {
    const s1 = call("sprint-create", { projectId: pid, name: "S1" }).result.sprint;
    task("open", { sprintId: s1.id });
    const r = call("sprint-complete", { id: s1.id, carryTo: "nope" });
    assert.equal(r.ok, false);
    assert.match(r.error, /nothing was completed/);
    assert.equal(call("sprint-list", { projectId: pid }).result.sprints[0].status, "active");
    assert.equal(call("sprint-list", { projectId: pid }).result.sprints[0].issues.length, 1);
  });

  it("without carryTo, open issues go back to the backlog and the receipt says so", () => {
    const s1 = call("sprint-create", { projectId: pid, name: "S1" }).result.sprint;
    task("open", { sprintId: s1.id });
    const r = call("sprint-complete", { id: s1.id });
    assert.equal(r.result.carriedOver, 1);
    assert.equal(r.result.receipt.carriedTo, null);
  });

  it("marking a parent done warns about open sub-issues, never closes them", () => {
    const parent = task("Parent");
    const kid = task("Kid", { parentId: parent.id });
    const r = call("task-move-status", { id: parent.id, status: "done" });
    assert.equal(r.ok, true);
    assert.match(r.result.warning, /1 sub-issue is still open/);
    assert.ok(r.result.warning.includes(kid.ref));
    const viaUpdate = call("task-update", { id: parent.id, status: "in_progress" });
    assert.equal(viaUpdate.result.warning, undefined);
    const again = call("task-update", { id: parent.id, status: "done" });
    assert.match(again.result.warning, /still open/);
    call("task-move-status", { id: kid.id, status: "done" });
    call("task-move-status", { id: parent.id, status: "in_progress" });
    assert.equal(call("task-move-status", { id: parent.id, status: "done" }).result.warning, undefined);
  });
});
