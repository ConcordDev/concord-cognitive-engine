// tests/depth/agents-run-delete-behavior.test.js — REAL behavioral tests
// for agents-014 (Review 5 SPLIT, dossier 8482): run history had no delete
// after a completed run, while agent / task-definition / trigger deletes all
// arm "Confirm delete?". Pins the new deleteRun lens action:
//   1. executeRun → listRuns → deleteRun → listRuns: the completed run is
//      gone from the caller's history.
//   2. deleteRun with a missing id refuses ("run not found").
//   3. deleteRun refuses a non-terminal run ("run not terminal") — no
//      public action leaves a run non-terminal (executeRun completes
//      synchronously), so the running run is seeded directly in agent
//      state for this leg.
//   4. Per-user ownership isolation: a run created under ctxA is invisible
//      to and undeletable by ctxB.
// Follows the established shared-server-boot depth harness (see the sibling
// server/tests/depth/agents-task-definitions-behavior.test.js). Isolated DB
// via a unique DB_PATH so this file never collides with a parallel run.

import { randomUUID } from "node:crypto";
process.env.DB_PATH = process.env.DB_PATH || `/tmp/agents-run-delete-${process.pid}-${Date.now()}.db`;

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx, macroRuntime } from "./_harness.js";

describe("agents — deleteRun round-trip + guards (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx(`agents-rundeleted-${randomUUID()}`); });

  it("executeRun → listRuns → deleteRun → listRuns: the completed run is gone", async () => {
    const run = await lensRun("agents", "executeRun", {
      params: { agentId: "rd1", agentName: "R", goal: "g", tools: ["dtu_read", "classify"], maxSteps: 4 },
    }, ctx);
    assert.equal(run.ok, true);
    const list = await lensRun("agents", "listRuns", { params: { agentId: "rd1" } }, ctx);
    assert.equal(list.ok, true);
    assert.equal(list.result.runs.length, 1);
    const id = list.result.runs[0].id;
    assert.ok(id);
    assert.notEqual(list.result.runs[0].status, "running");

    const del = await lensRun("agents", "deleteRun", { params: { runId: id } }, ctx);
    assert.equal(del.result.deleted, true);
    const after = await lensRun("agents", "listRuns", { params: { agentId: "rd1" } }, ctx);
    assert.ok(!after.result.runs.some((r) => r.id === id));
  });

  it("deleteRun refuses a missing id", async () => {
    const del = await lensRun("agents", "deleteRun", { params: { runId: "no-such-run" } }, ctx);
    assert.equal(del.result.ok, false);
    assert.match(del.result.error, /run not found/);
  });

  it("deleteRun refuses a non-terminal run", async () => {
    const run = await lensRun("agents", "executeRun", {
      params: { agentId: "rd2", agentName: "R", goal: "g", tools: ["dtu_read", "classify"], maxSteps: 4 },
    }, ctx);
    assert.equal(run.ok, true);
    const list = await lensRun("agents", "listRuns", { params: { agentId: "rd2" } }, ctx);
    const id = list.result.runs[0].id;
    // Seed the run as still running: no public action leaves a run
    // non-terminal, so reach the live agent state directly.
    const { STATE } = await macroRuntime(`agents-rundeleted-state-${randomUUID()}`);
    const agentState = STATE.agentsLens;
    assert.ok(agentState, "agentsLens state exists after a run");
    const runs = agentState.runs.get(ctx.actor.userId);
    assert.ok(runs, "caller's run list exists in agent state");
    const seeded = runs.find((r) => r.id === id);
    assert.ok(seeded, "seeded run found in agent state");
    seeded.status = "running";

    const del = await lensRun("agents", "deleteRun", { params: { runId: id } }, ctx);
    assert.equal(del.result.ok, false);
    assert.match(del.result.error, /run not terminal/);
    const after = await lensRun("agents", "listRuns", { params: { agentId: "rd2" } }, ctx);
    assert.ok(after.result.runs.some((r) => r.id === id));
  });

  it("a run is invisible to and undeletable by a different user", async () => {
    const ctxA = await depthCtx(`agents-rundeleted-owner-a-${randomUUID()}`);
    const ctxB = await depthCtx(`agents-rundeleted-owner-b-${randomUUID()}`);
    const run = await lensRun("agents", "executeRun", {
      params: { agentId: "rd3", agentName: "R", goal: "g", tools: ["dtu_read", "classify"], maxSteps: 4 },
    }, ctxA);
    assert.equal(run.ok, true);
    const listA = await lensRun("agents", "listRuns", { params: { agentId: "rd3" } }, ctxA);
    assert.equal(listA.result.runs.length, 1);
    const id = listA.result.runs[0].id;
    const listB = await lensRun("agents", "listRuns", { params: { agentId: "rd3" } }, ctxB);
    assert.equal(listB.result.runs.length, 0);
    const del = await lensRun("agents", "deleteRun", { params: { runId: id } }, ctxB);
    assert.equal(del.result.ok, false);
    assert.match(del.result.error, /run not found/);
    const after = await lensRun("agents", "listRuns", { params: { agentId: "rd3" } }, ctxA);
    assert.ok(after.result.runs.some((r) => r.id === id));
  });
});
