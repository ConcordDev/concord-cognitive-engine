// tests/code-change-tab-lens-actions.test.js
//
// The Change tab (code.propose-verified-patch) returned retries_exhausted in
// ~9 ms on live: it called runMacro("code","multi-file-plan") and
// runMacro("code","multi-file-apply"), but both are registered only as lens
// actions, so the real runMacro threw "macro not found: code.multi-file-plan"
// on every attempt. code.push-proposal-create derived its patch the same way.
//
// This boots the real server: the ctx has no runMacro of its own, exactly like
// /api/lens/run traffic, so every nested call goes through the real
// dispatchers. The model is a stub returning a one-line edit.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/code-change-tab-lens-actions.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun, depthCtx } from "./depth/_harness.js";

const PID = "change-tab-proj";
const BEFORE = "export function greet(name) {\n  return 'hi ' + name;\n}\n";
const AFTER = "export function greet(name) {\n  return 'hello ' + name;\n}\n";

/** A model that answers the plan prompt with one edit to src/greet.js. */
const planModel = (calls) => async ({ messages }) => {
  calls.push(messages.at(-1)?.content || "");
  return { ok: true, text: JSON.stringify({ edits: [{ filename: "src/greet.js", reason: "say hello", before: BEFORE, after: AFTER }] }) };
};

describe("Change tab: propose-verified-patch reaches its lens actions", () => {
  let ctx;
  before(async () => {
    await load();
    ctx = await depthCtx("change-tab");
    assert.equal(ctx.runMacro, undefined, "the ctx carries no runMacro of its own, like /api/lens/run");
    const w = await lensRun("code", "files-write", { params: { projectId: PID, path: "src/greet.js", content: BEFORE } }, ctx);
    assert.equal(w.ok, true, JSON.stringify(w));
  });

  it("returns a checked change for a one-line edit", async () => {
    const calls = [];
    ctx.llm = { enabled: true, chat: planModel(calls) };
    const r = await lensRun("code", "propose-verified-patch", { params: { projectId: PID, taskQuery: "make greet say hello" } }, ctx);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
    const out = { result: r.result }; // the harness unwraps a success to the handler's result
    assert.equal(out.result.attemptsUsed, 1);
    assert.equal(calls.length, 1, "the plan asked the model once");
    assert.match(calls[0], /src\/greet\.js/, "the plan saw the project's file through retrieval");
    assert.deepEqual(out.result.edits.map((e) => [e.filename, e.before, e.after]), [["src/greet.js", BEFORE, AFTER]]);
    assert.equal(out.result.verification.ok, true);
    const f = out.result.verification.files.find((x) => x.filename === "src/greet.js");
    assert.equal(f.syntax.checked, true);
    assert.equal(f.syntax.ok, true);
    // multi-file-apply ran (it only writes code_script DTUs, so a project edit is reported skipped).
    assert.equal(out.result.apply.attempted, true);
    assert.equal(out.result.apply.error, undefined, JSON.stringify(out.result.apply));
    // The project file itself is untouched until the member accepts it.
    const read = await lensRun("code", "files-read", { params: { projectId: PID, path: "src/greet.js" } }, ctx);
    assert.equal(read.result.content, BEFORE);
  });

  it("a model that never produces a valid edit still ends honestly, after real model calls", async () => {
    const calls = [];
    ctx.llm = { enabled: true, chat: async ({ messages }) => { calls.push(messages.at(-1)?.content || ""); return { ok: true, text: "not json" }; } };
    const r = await lensRun("code", "propose-verified-patch", { params: { projectId: PID, taskQuery: "make greet say hello", maxRetries: 1 } }, ctx);
    assert.equal(r.result.ok, false);
    assert.equal(r.result.reason, "retries_exhausted");
    assert.equal(calls.length, 2, "each attempt reached the model");
    assert.match(r.result.lastAttempt.error, /could not parse plan/);
    assert.doesNotMatch(JSON.stringify(r.result), /macro not found/);
  });

  it("push-proposal-create derives its verified patch through the same path", async () => {
    ctx.llm = { enabled: true, chat: planModel([]) };
    const r = await lensRun("code", "push-proposal-create", { params: { projectId: PID, taskQuery: "make greet say hello", repo: "acme/greet", ref: "main", branchName: "concord/hello" } }, ctx);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
    assert.doesNotMatch(JSON.stringify(r.result), /macro not found/);
    assert.match(JSON.stringify(r.result), /src\/greet\.js/, "the proposal carries the derived edit");
  });

  it("code.build (New file draft) writes its draft through files-write", async () => {
    ctx.llm = { enabled: true, chat: async () => ({ ok: true, text: "console.log(2 + 2);\n" }) };
    const r = await lensRun("code", "build", { params: { projectId: PID, path: "draft.js", request: "print four", maxIterations: 1 } }, ctx);
    assert.doesNotMatch(JSON.stringify(r.result), /macro not found/);
    // The draft was written; its run is refused honestly (host JS execution is retired, INC-145).
    assert.equal(r.result.artifact.path, "draft.js");
    const read = await lensRun("code", "files-read", { params: { projectId: PID, path: "draft.js" } }, ctx);
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.result.content, "console.log(2 + 2);");
  });
});
