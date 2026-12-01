// server/tests/home-improvement-project-update.test.js
//
// FIX-home-improvement-011 — projects were the only record type in the
// home-improvement lens with no update path: boards (board-update), pros
// (pro-update) and inventory (inventory-update) all had one, while a
// project could be created, status-stepped and deleted but never edited.
// project-update closes that gap with the same bounds policy as
// project-add (GB-1539): over-limit fields refuse with invalid_input and
// nothing silently truncates. Harness mirrors bounds-home-improvement.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerHomeImprovementActions from "../domains/homeimprovement.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`home-improvement.${name}`);
  if (!fn) throw new Error(`home-improvement.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerHomeImprovementActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; });

const ctxA = { actor: { userId: "upd_hi_a" }, userId: "upd_hi_a" };
const ctxB = { actor: { userId: "upd_hi_b" }, userId: "upd_hi_b" };

function seedProject(ctx = ctxA, overrides = {}) {
  const r = call("project-add", ctx, { name: "Kitchen redo", room: "kitchen", budget: 5000, notes: "phase 1", ...overrides });
  assert.equal(r.ok, true);
  return r.result.project;
}

describe("FIX-home-improvement-011 — project-update", () => {
  it("edits name, room, budget and notes, and the edit persists in project-list", () => {
    const p = seedProject();
    const r = call("project-update", ctxA, { id: p.id, name: "Kitchen + bath", room: "bathroom", budget: 7500, notes: "phase 2" });
    assert.equal(r.ok, true);
    assert.equal(r.result.project.id, p.id);
    assert.equal(r.result.project.name, "Kitchen + bath");
    assert.equal(r.result.project.room, "bathroom");
    assert.equal(r.result.project.budget, 7500);
    assert.equal(r.result.project.notes, "phase 2");
    const listed = call("project-list", ctxA, {});
    assert.equal(listed.result.projects[0].name, "Kitchen + bath");
  });

  it("a partial edit keeps the untouched fields", () => {
    const p = seedProject();
    const r = call("project-update", ctxA, { id: p.id, budget: 6000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.project.name, "Kitchen redo");
    assert.equal(r.result.project.room, "kitchen");
    assert.equal(r.result.project.notes, "phase 1");
    assert.equal(r.result.project.budget, 6000);
  });

  it("an over-limit name refuses with invalid_input and changes nothing", () => {
    const p = seedProject();
    const r = call("project-update", ctxA, { id: p.id, name: "x".repeat(300) });
    assert.equal(r.ok, false);
    assert.equal(r.error, "invalid_input");
    assert.match(r.message, /200 characters/);
    assert.equal(call("project-list", ctxA, {}).result.projects[0].name, "Kitchen redo");
  });

  it("a negative or over-cap budget refuses and changes nothing", () => {
    const p = seedProject();
    assert.equal(call("project-update", ctxA, { id: p.id, budget: -1 }).error, "invalid_input");
    assert.equal(call("project-update", ctxA, { id: p.id, budget: 99999999999 }).error, "invalid_input");
    assert.equal(call("project-list", ctxA, {}).result.projects[0].budget, 5000);
  });

  it("an empty name refuses as required", () => {
    const p = seedProject();
    const r = call("project-update", ctxA, { id: p.id, name: "   " });
    assert.equal(r.ok, false);
    assert.equal(r.error, "project name required");
  });

  it("is owner-scoped: another user's project is not found and unchanged", () => {
    const p = seedProject(ctxA);
    const r = call("project-update", ctxB, { id: p.id, name: "Hijacked" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "project not found");
    assert.equal(call("project-list", ctxA, {}).result.projects[0].name, "Kitchen redo");
  });

  it("an unknown id is project not found", () => {
    seedProject();
    const r = call("project-update", ctxA, { id: "proj_nope", name: "X" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "project not found");
  });
});
