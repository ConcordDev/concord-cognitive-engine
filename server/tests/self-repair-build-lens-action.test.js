// tests/self-repair-build-lens-action.test.js
//
// buildLoopGenerateFix (lib/self-repair-orchestrator.js) drove code.build with
// runMacro("code","build"), but code.build is registered only as a lens action,
// so the real runMacro threw "macro not found: code.build" and the adapter
// could never produce a fix. It now resolves code.build through both
// registries (lib/dual-registry-resolve.js).
//
// The first test boots the real server: the real runMacro, the real lens
// action registry, the real code.build, with a stub model.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/self-repair-build-lens-action.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { load, depthCtx } from "./depth/_harness.js";
import { buildLoopGenerateFix } from "../lib/self-repair-orchestrator.js";

describe("buildLoopGenerateFix reaches code.build", () => {
  it("on the real server: returns the program code.build drafted, not 'macro not found'", async () => {
    const { runMacro } = await load();
    const ctx = await depthCtx("self-repair-build");
    let asked = "";
    ctx.llm = { enabled: true, chat: async ({ messages }) => { asked = messages.at(-1)?.content || ""; return { ok: true, text: "function fixed(o) { return o?.x ?? 1; }\n" }; } };
    const generateFix = buildLoopGenerateFix(runMacro, { ctx, projectId: "self-repair-test" });
    const fix = await generateFix({ message: "TypeError: cannot read 'x' of undefined" });
    assert.equal(fix.kind, "code_change");
    assert.equal(fix.code, "function fixed(o) { return o?.x ?? 1; }", JSON.stringify(fix).slice(0, 400));
    assert.match(asked, /cannot read 'x' of undefined/, "the fault reached the model");
    assert.doesNotMatch(JSON.stringify(fix), /macro not found/);
  });

  it("uses runMacro when code.build is a macro, and reports unavailable when it is neither", async () => {
    const calls = [];
    const runMacro = async (d, n, input) => { calls.push(`${d}.${n}`); return { ok: true, result: { status: "done", artifact: { code: "ok()" } } }; };
    const viaMacro = await buildLoopGenerateFix(runMacro, { lensActions: new Map() })({ message: "x" });
    assert.deepEqual(calls, ["code.build"]);
    assert.equal(viaMacro.status, "done");
    assert.equal(viaMacro.code, "ok()");

    const none = await buildLoopGenerateFix(null, { lensActions: new Map() })({ message: "x" });
    assert.equal(none.status, "unavailable");
    assert.equal(none.code, null);
  });
});
