// code.github-import records what it pulled as the project's first commit.
// Without it an imported project has no "last commit" and nothing to stage, so a
// Concord Code pin answers no_commit forever and the repo can never be verified
// or pushed. GitHub is a recorded shim; every code.* call is the real handler.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCodeActions from "../domains/code.js";
import { readPinSources, workspaceOf } from "../lib/concord-code/pin-sources.js";

const ACTIONS = new Map();
const REMOTE = { "src/total.js": "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n", "src/total.pin.test.js": "test('qty', () => {});\n" };
const github = {
  "github.repo-tree": async () => ({ ok: true, result: { ref: "main", truncated: false, tree: Object.entries(REMOTE).map(([path, c]) => ({ path, type: "blob", size: c.length })) } }),
  "github.file-get": async (p) => ({ ok: true, result: { path: p.path, sha: "s", content: REMOTE[p.path] } }),
};
const ctx = { actor: { userId: "u1" }, userId: "u1" };
ctx.runMacro = async (d, n, p, c) => (d === "code" ? ACTIONS.get(`code.${n}`)(c || ctx, { id: null, data: {}, meta: {} }, p) : github[`${d}.${n}`](p));
const call = (name, params) => ACTIONS.get(`code.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

before(() => registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

describe("code.github-import", () => {
  it("makes the pulled files the project's first commit, and leaves nothing looking changed", async () => {
    const imp = await call("github-import", { repo: "acme/shop" });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const projectId = imp.result.project.id;
    const log = (await call("git-log", { projectId })).result.log;
    assert.equal(log.length, 1);
    assert.equal(log[0].message, "Imported acme/shop @ main");
    assert.deepEqual(log[0].tree, REMOTE);
    assert.deepEqual(imp.result.commit, { id: log[0].id, number: log[0].number });
    const st = (await call("git-status", { projectId })).result;
    assert.equal(st.head, log[0].id);
    assert.equal(st.clean, true);
  });

  it("so a fix saved on top of it has old code for a pin to fail on", async () => {
    const projectId = (await call("github-import", { repo: "acme/shop" })).result.project.id;
    await call("files-write", { projectId, path: "src/total.js", content: "export const total = () => 6;\n" });
    const src = readPinSources(workspaceOf(globalThis._concordSTATE), { userId: "u1", projectId, path: "src/total.js", pinPath: "src/total.pin.test.js" });
    assert.equal(src.ok, true, JSON.stringify(src));
    assert.equal(src.pristine, REMOTE["src/total.js"]);
  });

  it("Proof still measures against GitHub's content, not the import commit", async () => {
    const projectId = (await call("github-import", { repo: "acme/shop" })).result.project.id;
    const p = (await call("proof-get", { projectId })).result.proof;
    assert.equal(p.base.kind, "remote");
    assert.equal(p.changes.length, 0);
  });
});
