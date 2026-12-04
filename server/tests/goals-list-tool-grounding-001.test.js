// FIX-goals-001 (tool-path half, Pair 3 post-deploy re-walk):
// with a goal saved and standing in the lens, the assistant
// answered "You don't have any goals saved right now—the Goals
// lens shows 0 goals." Its first attempt's evidence showed the
// "goals.list" lens action marked FAILED. Source read: the Ask
// facts provider landed in the shipped build, but the tool path
// had no goals list to call — "goals.list" resolved to nothing,
// and the bulk-registered goals.list_mine reads the DTU store
// while the Goals lens saves its goals as generic lens
// artifacts (STATE.lensArtifacts via lens.create). goals.list
// and goals.list_mine now read that same store under lens.list's
// visibility rule, so the tool path grounds in the lens's real
// contents instead of failing into a confident zero.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerGoalsActions from "../domains/goals.js";

function buildMacros(register) {
  const map = new Map();
  register((domain, name, fn) => map.set(`${domain}.${name}`, fn));
  return map;
}
function call(map, name, ctx, params) {
  const fn = map.get(`goals.${name}`);
  assert.ok(fn, `goals.${name} registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params || {});
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ctxAnon = { actor: { userId: "anon" }, userId: "anon" };

let MACROS;
before(() => { MACROS = buildMacros(registerGoalsActions); });
beforeEach(() => {
  globalThis._concordSTATE = {
    lensArtifacts: new Map([
      ["g1", {
        id: "g1", domain: "goals", type: "goal", ownerId: "user_a",
        title: "Run a marathon",
        data: { title: "Run a marathon", status: "active", category: "Health", targetDate: "2027-05-01", progress: 40 },
        meta: { status: "active" },
        createdAt: "2026-12-04T12:00:00.000Z", updatedAt: "2026-12-04T12:00:00.000Z",
      }],
      ["g2", {
        id: "g2", domain: "goals", type: "goal", ownerId: "user_b",
        title: "Someone else's goal",
        data: { title: "Someone else's goal", status: "active" },
        meta: { status: "active" },
        createdAt: "2026-12-04T12:00:00.000Z", updatedAt: "2026-12-04T12:00:00.000Z",
      }],
      ["x1", {
        id: "x1", domain: "goals", type: "challenge", ownerId: "user_a",
        title: "Not a goal",
        data: { title: "Not a goal" }, meta: {},
        createdAt: "2026-12-04T12:00:00.000Z", updatedAt: "2026-12-04T12:00:00.000Z",
      }],
    ]),
  };
});

test("goals.list grounds in the lens store: the standing goal is returned", () => {
  const r = call(MACROS, "list", ctxA, {});
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 1);
  assert.equal(r.result.active, 1);
  assert.equal(r.result.goals[0].title, "Run a marathon");
  assert.equal(r.result.goals[0].targetDate, "2027-05-01");
});

test("goals.list_mine reads the same store (not the DTU store)", () => {
  const r = call(MACROS, "list_mine", ctxA, {});
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 1);
  assert.equal(r.result.items[0].title, "Run a marathon");
});

test("another user's private goal is not listed", () => {
  const r = call(MACROS, "list", ctxB, {});
  assert.equal(r.result.total, 1);
  assert.equal(r.result.goals[0].title, "Someone else's goal");
});

test("anonymous callers see no private goals", () => {
  const r = call(MACROS, "list", ctxAnon, {});
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 0);
});

test("guard: an empty store answers a true zero, not a failure", () => {
  globalThis._concordSTATE = { lensArtifacts: new Map() };
  const r = call(MACROS, "list", ctxA, {});
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 0);
  assert.equal(r.result.goals.length, 0);
});
