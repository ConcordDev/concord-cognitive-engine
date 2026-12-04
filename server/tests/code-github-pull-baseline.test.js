// Code lens: a GitHub pull records a baseline commit of what GitHub had, and
// github-push no longer answers ok:true for a push that never left Concord.
// GitHub is a fake transport; nothing leaves the process.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import registerCodeActions from "../domains/code.js";

const REMOTE = { "src/total.js": "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n", "README.md": "# shop\n" };
const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const run = (user, name, params) => ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);

let realFetch, savedState;
before(() => {
  savedState = globalThis._concordSTATE;
  globalThis._concordSTATE = { dtus: new Map() };
  realFetch = globalThis.fetch;
  const fake = async (url) => {
    const u = String(url);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (u === "https://api.github.com/repos/acme/shop") return json({ html_url: "https://github.com/acme/shop", default_branch: "main" });
    if (u.startsWith("https://api.github.com/repos/acme/shop/git/trees/main")) return json({ tree: Object.entries(REMOTE).map(([path, c]) => ({ path, type: "blob", size: c.length })) });
    const raw = u.match(/^https:\/\/raw\.githubusercontent\.com\/acme\/shop\/main\/(.+)$/);
    if (raw && REMOTE[raw[1]] != null) return new Response(REMOTE[raw[1]], { status: 200 });
    return new Response("not found", { status: 404 });
  };
  globalThis.fetch = fake;
  __setPublicFetchTestTransport(fake);
  clearExternalFetchCache();
});
after(() => { globalThis.fetch = realFetch; __setPublicFetchTestTransport(null); clearExternalFetchCache(); globalThis._concordSTATE = savedState; });

const gitOf = (user, pid) => globalThis._concordSTATE.codeLens.gitState.get(user).get(pid);

describe("code.github-pull baseline commit", () => {
  it("commits exactly what GitHub had, so a fix has a before to pin against", async () => {
    const p = run("u1", "projects-create", { name: "shop" }).result.project;
    const r = await run("u1", "github-pull", { projectId: p.id, owner: "acme", repo: "shop" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.pulledFiles, 2);
    assert.match(r.result.baselineCommit.message, /^Pulled acme\/shop @ main$/);
    const git = gitOf("u1", p.id);
    assert.equal(git.head, r.result.baselineCommit.id);
    assert.deepEqual(git.log[0].tree, REMOTE);
    assert.equal(git.modified.size, 0);
    // A later edit is a change against that baseline, and can be committed.
    run("u1", "files-write", { projectId: p.id, path: "src/total.js", content: "fixed\n" });
    assert.deepEqual([...gitOf("u1", p.id).modified], ["src/total.js"]);
  });

  it("does not fold uncommitted work into the baseline, and leaves it uncommitted", async () => {
    const p = run("u1", "projects-create", { name: "busy" }).result.project;
    run("u1", "files-write", { projectId: p.id, path: "notes.md", content: "mine\n" });
    const r = await run("u1", "github-pull", { projectId: p.id, owner: "acme", repo: "shop" });
    assert.equal(r.ok, true);
    assert.equal(r.result.baselineSkipped, null);
    const git = gitOf("u1", p.id);
    assert.equal(git.head, r.result.baselineCommit.id);
    assert.deepEqual(git.log[0].tree, REMOTE);
    assert.deepEqual([...git.modified], ["notes.md"]);
  });
});

describe("code.github-push", () => {
  it("never answers ok for a push that does not reach GitHub, and logs nothing", async () => {
    const p = run("u1", "projects-create", { name: "pushy" }).result.project;
    await run("u1", "github-pull", { projectId: p.id, owner: "acme", repo: "shop" });
    const r = run("u1", "github-push", { projectId: p.id, message: "ship it" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "push_not_available");
    assert.match(r.message, /Nothing was sent to GitHub/);
    assert.deepEqual(run("u1", "github-remote-status", { projectId: p.id }).result.pushLog, []);
  });
});
