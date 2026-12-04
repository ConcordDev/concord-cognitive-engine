// FD-F2, commune half (Pair 3 Draw 6, Review 5, 2026-12-03) —
// communes had no exit at all: the detail offered no Edit, Delete or
// Leave, so a commune once created stood forever (the battery
// commune "PR5FD6 Commune" is the standing exhibit). commune_leave
// removes the caller's own membership; commune_delete is the
// founder's alone, refuses anyone else by name, and takes the
// member rows with the commune. commune_status now also reports
// isFounder so the surface can offer the right exit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./_harness.js";

describe("FD-F2 — communes have exits", () => {
  it("a member can leave; leaving twice refuses by name", async () => {
    const { runMacro, ctx: founderCtx } = await macroRuntime("depth:federation:commune-exit-founder");
    const created = await runMacro("federation", "commune_create", { name: `Leavable ${Date.now()}` }, founderCtx);
    assert.equal(created.ok, true);

    const { runMacro: run2, ctx: memberCtx } = await macroRuntime("depth:federation:commune-exit-member");
    await run2("federation", "commune_join", { communeId: created.communeId }, memberCtx);
    const left = await run2("federation", "commune_leave", { communeId: created.communeId }, memberCtx);
    assert.equal(left.ok, true, JSON.stringify(left));
    assert.equal(left.left, true);

    const status = await runMacro("federation", "commune_status", { communeId: created.communeId }, founderCtx);
    assert.equal(status.memberCount, 1);
    assert.equal(status.isFounder, true);

    const again = await run2("federation", "commune_leave", { communeId: created.communeId }, memberCtx);
    assert.equal(again.ok, false);
    assert.equal(again.reason, "not_a_member");
  });

  it("only the founder can delete; the delete takes the members with it", async () => {
    const { runMacro, ctx: founderCtx } = await macroRuntime("depth:federation:commune-del-founder");
    const created = await runMacro("federation", "commune_create", { name: `Deletable ${Date.now()}` }, founderCtx);
    assert.equal(created.ok, true);

    const { runMacro: run2, ctx: otherCtx } = await macroRuntime("depth:federation:commune-del-other");
    await run2("federation", "commune_join", { communeId: created.communeId }, otherCtx);
    const refused = await run2("federation", "commune_delete", { communeId: created.communeId }, otherCtx);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /only the founder/);

    const del = await runMacro("federation", "commune_delete", { communeId: created.communeId }, founderCtx);
    assert.equal(del.ok, true, JSON.stringify(del));
    const status = await runMacro("federation", "commune_status", { communeId: created.communeId }, founderCtx);
    assert.equal(status.ok, false);
    assert.equal(status.reason, "not_found");
  });
});
