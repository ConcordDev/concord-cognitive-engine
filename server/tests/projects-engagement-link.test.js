/**
 * Project <-> engagement link: a project can be created against an existing engagement or create
 * one; the engagement lists its project and the project's open issues.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerProjects from "../domains/projects.js";
import registerConsulting from "../domains/consulting.js";

const map = new Map();
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const call = (d, n, p = {}) => map.get(`${d}.${n}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("project and engagement link", () => {
  before(() => {
    const reg = (d, n, fn) => map.set(`${d}.${n}`, fn);
    registerProjects(reg);
    registerConsulting(reg);
  });
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("creates a linked pair, and the engagement lists the project and its open issues", () => {
    const made = call("projects", "project-create", { name: "Website rebuild", newEngagement: { client: "Acme", rate: 150 } });
    assert.equal(made.ok, true);
    const pid = made.result.project.id;
    call("projects", "task-create", { projectId: pid, title: "One" });
    call("projects", "task-create", { projectId: pid, title: "Two" });
    const engs = call("consulting", "engagement-list").result.engagements;
    assert.equal(engs.length, 1);
    assert.equal(engs[0].client, "Acme");
    assert.equal(engs[0].projectId, pid);
    assert.equal(engs[0].projectName, "Website rebuild");
    assert.equal(engs[0].openIssues, 2);
    const got = call("projects", "project-get", { id: pid });
    assert.equal(got.result.engagement.id, engs[0].id);
  });

  it("links an existing engagement, refuses an unknown one, and can unlink", () => {
    const eng = call("consulting", "engagement-create", { name: "Retainer", client: "Beta", rate: 100 }).result.engagement;
    assert.equal(call("projects", "project-create", { name: "P0", engagementId: "nope" }).error, "engagement not found");
    const pid = call("projects", "project-create", { name: "P1", engagementId: eng.id }).result.project.id;
    assert.equal(call("consulting", "engagement-list").result.engagements[0].projectId, pid);
    call("projects", "project-update", { id: pid, engagementId: null });
    assert.equal(call("consulting", "engagement-list").result.engagements[0].projectId, null);
    assert.equal(call("projects", "project-get", { id: pid }).result.engagement, null);
  });

  it("a deleted engagement leaves no stale name on the project", () => {
    const eng = call("consulting", "engagement-create", { name: "Gone", client: "C", rate: 1 }).result.engagement;
    const pid = call("projects", "project-create", { name: "P2", engagementId: eng.id }).result.project.id;
    call("consulting", "engagement-delete", { id: eng.id });
    assert.equal(call("projects", "project-get", { id: pid }).result.engagement, null);
  });
});

describe("staffing reads project members", () => {
  before(() => {
    const reg = (d, n, fn) => map.set(`${d}.${n}`, fn);
    registerProjects(reg);
    registerConsulting(reg);
  });
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("puts the project's members on the roster once, and refuses an unknown project", () => {
    const pid = call("projects", "project-create", { name: "Roster" }).result.project.id;
    const first = call("consulting", "staffing-from-project", { projectId: pid });
    assert.equal(first.ok, true);
    assert.equal(first.result.added.length, 1);
    assert.equal(first.result.added[0].role, "Owner");
    const again = call("consulting", "staffing-from-project", { projectId: pid });
    assert.equal(again.result.added.length, 0);
    assert.equal(again.result.alreadyOnRoster, 1);
    assert.equal(call("consulting", "staffing-plan").result.consultants, 1);
    assert.equal(call("consulting", "staffing-from-project", { projectId: "nope" }).error, "project not found");
  });
});
