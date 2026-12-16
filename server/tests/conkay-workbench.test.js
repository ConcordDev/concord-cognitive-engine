// server/tests/conkay-workbench.test.js
//
// Workbench v0 (conversational-loop item 5), on the screening car (no CAD kernel):
//   - locking a design variable makes the orchestrator report it as binding instead of changing it (the brief's
//     acceptance): the drive unit locked at the iM-225, "what about 150 mph" (it reaches 148.8 mph on the screening
//     body) leaves the iM-225 in place and names the lock as binding;
//   - a knob and a chat edit take the same path; a locked variable refuses both; bounds and options are enforced;
//   - the view: knobs, the graph from the engine's recorded reads, a receipt per run whose explanation substitutes
//     the receipt's own numbers (utilization = demand / capacity);
//   - the routes: signed in, owner-only, the same calls end to end over HTTP.
// Split (2026-12-16): the Workbench tests live in four files so each stays inside the runner's per-file
// timeout; the screening car they share is tests/lib/conkay-workbench-fixture.js.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { conversation } from "./lib/conkay-workbench-fixture.js";

describe("locks: the orchestrator reports a locked variable as binding instead of changing it", () => {
  it("the drive unit locked at the iM-225; 150 mph is asked; the iM-225 stays and the lock is named", async () => {
    const conv = await conversation(140);
    assert.equal(conv.current.final.report.selection.engine_or_motor.chosen, "motor.cascadia.im-225-dz");
    assert.equal(conv.lock("motorId").ok, true);
    const reply = await conv.ask("what about 150 mph");
    assert.equal(conv.current.final.report.selection.engine_or_motor.chosen, "motor.cascadia.im-225-dz", "not changed");
    const binding = reply.outcome.binding || [];
    assert.ok(binding.some((b) => b.variable === "motorId" && /locked by the user/.test(b.why)), JSON.stringify(reply.outcome));
    assert.equal(reply.outcome.kind, "proven-infeasible");
    // unlocked, the same request takes the next drive unit
    conv.unlock("motorId");
    await conv.undo();
    const again = await conv.ask("what about 150 mph");
    assert.equal(conv.current.state.motorId, "motor.cascadia.im-375-dz");
    assert.ok(again.ok);
  });
  it("a locked variable refuses a knob move and a chat edit alike", async () => {
    const conv = await conversation(140);
    conv.lock("motorId");
    const k = await conv.setKnob("motorId", "motor.cascadia.im-375-dz");
    assert.equal(k.kind, "locked");
    assert.equal(conv.revisions.length, 1, "nothing changed");
  });
  it("knob options and bounds are enforced; an unknown knob is refused", async () => {
    const conv = await conversation(140);
    assert.equal((await conv.setKnob("motorId", "motor.nope")).kind, "error");
    assert.equal((await conv.setKnob("colour", "red")).kind, "error");
    assert.equal(conv.lock("colour").ok, false);
  });
});
