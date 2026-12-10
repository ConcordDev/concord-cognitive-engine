// Code lens: a keyless GitHub pull always leaves what GitHub had in a commit,
// even into a project holding uncommitted work, so a fix to a pulled file can be
// pinned, verified and pushed. Before: the pull skipped its commit there, the
// pulled files sat in no commit, and the pin path answered file_not_in_commit /
// no_commit for good. A pull also never overwrites the member's uncommitted copy.
// GitHub is a fake transport; nothing leaves the process.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { readPinSources, readProjectState, workspaceOf } from "../lib/concord-code/pin-sources.js";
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

const ws = () => workspaceOf(globalThis._concordSTATE);
const gitOf = (user, pid) => ws().gitState.get(user).get(pid);
const FIX = "export const total = (xs) => xs.reduce((s, x) => s + x.price * (x.qty ?? 1), 0);\n";
const PIN = "import { total } from './total.js';\nif (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('qty ignored');\n";

describe("keyless code.github-pull into a project with uncommitted work", () => {
  it("commits what GitHub had, so a fix to a pulled file can be pinned and pushed", async () => {
    const p = run("u2", "projects-create", { name: "busy" }).result.project;
    run("u2", "files-write", { projectId: p.id, path: "notes.md", content: "mine\n" });
    const r = await run("u2", "github-pull", { projectId: p.id, owner: "acme", repo: "shop" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.result.baselineCommit, "the pull records a commit");

    run("u2", "files-write", { projectId: p.id, path: "src/total.js", content: FIX });
    run("u2", "files-write", { projectId: p.id, path: "src/total.pin.test.js", content: PIN });
    const src = readPinSources(ws(), { userId: "u2", projectId: p.id, path: "src/total.js", pinPath: "src/total.pin.test.js" });
    assert.equal(src.ok, true, JSON.stringify(src));
    assert.equal(src.pristine, REMOTE["src/total.js"]);
    assert.equal(src.fixed, FIX);
    assert.equal(src.headId, r.result.baselineCommit.id);

    const st = readProjectState(ws(), { userId: "u2", projectId: p.id, paths: ["src/total.js"] });
    assert.equal(st.ok, true);
    assert.equal(st.remote.repo, "acme/shop");
    assert.equal(st.remote.base["src/total.js"], REMOTE["src/total.js"]);
    // The member's own note is still theirs, uncommitted, outside the baseline.
    assert.equal(gitOf("u2", p.id).log[0].tree["notes.md"], undefined);
    assert.ok(st.uncommitted.includes("notes.md"));
  });

  it("keeps the member's uncommitted copy of a pulled file instead of overwriting it", async () => {
    const p = run("u3", "projects-create", { name: "edited" }).result.project;
    run("u3", "files-write", { projectId: p.id, path: "src/total.js", content: FIX });
    const r = await run("u3", "github-pull", { projectId: p.id, owner: "acme", repo: "shop" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.keptLocal, ["src/total.js"]);
    const files = ws().files.get("u3").get(p.id);
    assert.equal(files.get("src/total.js").content, FIX);
    const git = gitOf("u3", p.id);
    assert.equal(git.log[0].tree["src/total.js"], REMOTE["src/total.js"]);
    assert.equal(git.remoteBase["src/total.js"], REMOTE["src/total.js"]);
    assert.ok(git.modified.has("src/total.js"));
  });
});
