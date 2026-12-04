// Shipping a VERIFIED ticket's fix: commit it to the Concord project, or push it
// to GitHub through the governed proposal path. Real express app, real ledger,
// real receipt signing, a real code-lens workspace built through the code lens's
// own actions. GitHub is a fake at the connector-macro layer (github.branch-create
// / file-get / file-commit); nothing leaves the process.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";
import { _resetPushProposals } from "../../lib/code-push-governance.js";
import registerCodeActions from "../../domains/code.js";

const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN_SRC = "import { total } from './total.js';\ntest('qty counts', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";
const PIN = "src/total.pin.test.js";

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (user, name, params) => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};

// GitHub, as the connector macros would answer it.
let gh;
function fakeGithub() {
  gh = { calls: [], remote: { "src/total.js": BUGGY }, conflict: false };
  ACTIONS.set("github.branch-create", async (ctx, _a, p) => { gh.calls.push(["branch-create", ctx.actor.userId, p.repo, p.branchName, p.fromRef]); return { ok: true, result: { ref: `refs/heads/${p.branchName}` } }; });
  ACTIONS.set("github.file-get", async (_c, _a, p) => {
    gh.calls.push(["file-get", p.path, p.ref]);
    if (!(p.path in gh.remote)) return { ok: false, error: "provider_error", detail: { status: 404 } };
    return { ok: true, result: { content: gh.conflict ? "someone else's edit\n" : gh.remote[p.path], sha: `blob-${p.path}` } };
  });
  ACTIONS.set("github.file-commit", async (_c, _a, p) => { gh.calls.push(["file-commit", p.path, p.branch, p.sha ?? null]); return { ok: true, result: { commitSha: `c-${p.path}`, htmlUrl: `https://github.com/acme/shop/blob/${p.branch}/${p.path}` } }; });
}

let server, base, db, env;
const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
const savedState = globalThis._concordSTATE;
async function call(method, path, body, user = "u1") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
const gitOf = (user, pid) => globalThis._concordSTATE.codeLens.gitState.get(user).get(pid);

let n = 0;
/** A committed buggy file and pin test, then the fix saved; a ticket for that project. */
function setup(user = "u1", { remote = false } = {}) {
  const pid = code(user, "projects-create", { name: `shop-${++n}` }).project.id;
  code(user, "files-write", { projectId: pid, path: "src/total.js", content: BUGGY });
  code(user, "git-stage", { projectId: pid });
  code(user, "git-commit", { projectId: pid, message: "start" });
  code(user, "files-write", { projectId: pid, path: "src/total.js", content: FIXED });
  code(user, "files-write", { projectId: pid, path: PIN, content: PIN_SRC });
  if (remote) {
    const git = gitOf(user, pid);
    git.remote = { provider: "github", owner: "acme", repo: "shop", defaultBranch: "main" };
    git.remoteBaseRef = "main";
    git.remoteBase = { "src/total.js": BUGGY };
  }
  const tid = `T-${n}`;
  assert.equal(openTicket(db, { userId: user, ticket: { id: tid, title: "Total ignores qty", repo_kind: "concord", repo_id: pid } }).ok, true);
  return { pid, tid };
}
async function verify(user, tid, pid) {
  const body = { projectId: pid, path: "src/total.js", pinPath: PIN };
  const j = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, body, user);
  assert.equal(j.status, 200, JSON.stringify(j.body));
  const red = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token }, user);
  const device = { execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: PIN, patchHash: j.body.patchHash, elapsedMs: 5,
    pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 } };
  assert.equal(red.status, 200);
  const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device }, user);
  assert.equal(rc.body.ticket?.status, "VERIFIED", JSON.stringify(rc.body));
  return rc.body.receipt.signature.digest;
}

before(async () => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  globalThis._concordSTATE = { dtus: new Map() };
  db = await ccDb();
  db.exec(AUDIT_DDL);
  env = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env, lensAction: (k) => ACTIONS.get(k) });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  globalThis._concordSTATE = savedState;
  if (savedKey === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY; else process.env.CONCORD_RECEIPT_SIGNING_KEY = savedKey;
  resetSigningKeyCache();
  _resetPushProposals();
});
beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "u1" });
  fakeGithub();
});

describe("apply: commit the verified fix to the project", () => {
  test("commits exactly the verified file and pin, with the receipt in the message; recorded on the ticket", async () => {
    const { pid, tid } = setup();
    const digest = await verify("u1", tid, pid);
    const r = await call("POST", `/api/concord-code/tickets/${tid}/apply`, { projectId: pid });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([...r.body.applied.paths].sort(), ["src/total.js", PIN].sort());
    const git = gitOf("u1", pid);
    const head = git.log.find((c) => c.id === git.head);
    assert.equal(head.tree["src/total.js"], FIXED);
    assert.equal(head.tree[PIN], PIN_SRC);
    assert.match(head.message, new RegExp(`\\[${tid}\\]; pin held on your device, receipt ${digest.slice(0, 16)}$`));
    assert.equal(git.modified.size + git.staged.size, 0);
    assert.equal(getTicket(db, tid, "u1").status, "VERIFIED");
    assert.equal(listEvents(db, tid, "u1").at(-1).kind, "applied");
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/apply`, { projectId: pid })).body.error, "nothing_to_commit");
  });

  test("refuses: not verified, changed since verified, other uncommitted work, wrong project, another member", async () => {
    const a = setup();
    assert.deepEqual((await call("POST", `/api/concord-code/tickets/${a.tid}/apply`, { projectId: a.pid })).body, { ok: false, error: "not_verified", status: "OPEN" });
    await verify("u1", a.tid, a.pid);
    code("u1", "files-write", { projectId: a.pid, path: "src/total.js", content: FIXED + "// later\n" });
    const ch = await call("POST", `/api/concord-code/tickets/${a.tid}/apply`, { projectId: a.pid });
    assert.deepEqual([ch.status, ch.body.error, ch.body.paths], [409, "changed_since_verified", ["src/total.js"]]);

    const b = setup();
    await verify("u1", b.tid, b.pid);
    code("u1", "files-write", { projectId: b.pid, path: "src/other.js", content: "x\n" });
    const other = await call("POST", `/api/concord-code/tickets/${b.tid}/apply`, { projectId: b.pid });
    assert.deepEqual([other.body.error, other.body.paths], ["other_changes_pending", ["src/other.js"]]);
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/apply`, { projectId: a.pid })).body.error, "wrong_project");
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/apply`, { projectId: b.pid }, "u2")).status, 404);
  });
});

describe("push: a governed proposal to a new branch, pushed only on approval", () => {
  test("proposal from what GitHub had to the verified content; approval creates the branch and commits", async () => {
    const { pid, tid } = setup("u1", { remote: true });
    await verify("u1", tid, pid);
    const p = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.proposal.status, "pending");
    assert.deepEqual([p.body.proposed.repo, p.body.proposed.base, p.body.proposed.branch], ["acme/shop", "main", `concord-code/${tid.toLowerCase()}`]);
    assert.deepEqual(p.body.proposed.paths, ["src/total.js", PIN]);
    assert.equal(gh.calls.length, 0, "proposing calls nothing on GitHub");

    const a = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId: p.body.proposal.id });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.push.ok, true);
    assert.deepEqual(gh.calls.map((c) => c[0]), ["branch-create", "file-get", "file-commit", "file-get", "file-commit"]);
    assert.deepEqual(gh.calls[0], ["branch-create", "u1", "acme/shop", `concord-code/${tid.toLowerCase()}`, "main"]);
    assert.deepEqual(gh.calls.filter((c) => c[0] === "file-commit").map((c) => [c[1], c[3]]), [["src/total.js", "blob-src/total.js"], [PIN, null]]);
    assert.deepEqual(a.body.push.committed.map((x) => x.path), ["src/total.js", PIN]);
    assert.equal(listEvents(db, tid, "u1").at(-1).kind, "pushed");
    const again = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId: p.body.proposal.id });
    assert.equal(again.body.ok, false);
    assert.equal(listEvents(db, tid, "u1").at(-1).kind, "pushed", "a second approval records nothing");
  });

  test("opt-in pull request: said on the proposal, opened into the base after every file lands, recorded on the ticket", async () => {
    const { pid, tid } = setup("u1", { remote: true });
    await verify("u1", tid, pid);
    const prs = [];
    ACTIONS.set("github.pr-create", async (ctx, _a, p) => { prs.push({ user: ctx.actor.userId, ...p }); return { ok: true, result: { number: 41, url: "https://github.com/acme/shop/pull/41" } }; });
    try {
      const plain = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid });
      assert.equal(plain.body.proposed.pull_request, null, "no PR unless asked for");
      const p = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid, openPullRequest: true, branchName: "concord-code/with-pr" });
      assert.equal(p.status, 200, JSON.stringify(p.body));
      assert.deepEqual(p.body.proposed.pull_request, { title: p.body.proposed.pull_request.title, into: "main" });
      assert.match(p.body.proposed.pull_request.title, new RegExp(`\\(${tid}\\)$`));
      assert.equal(prs.length, 0, "proposing opens nothing");
      const a = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId: p.body.proposal.id });
      assert.equal(a.status, 200, JSON.stringify(a.body));
      assert.deepEqual(a.body.push.pull_request, { ok: true, number: 41, url: "https://github.com/acme/shop/pull/41" });
      assert.equal(prs.length, 1);
      assert.deepEqual([prs[0].user, prs[0].repo, prs[0].head, prs[0].base], ["u1", "acme/shop", "concord-code/with-pr", "main"]);
      assert.match(prs[0].body, /ran on the member's device/);
      assert.doesNotMatch(prs[0].body, /EXECUTED|sandbox|certified/i);
      assert.deepEqual(listEvents(db, tid, "u1").at(-1).data.push.pull_request.number, 41);
    } finally { ACTIONS.delete("github.pr-create"); }
  });

  test("GitHub refusing the pull request keeps the push and records the refusal", async () => {
    const { pid, tid } = setup("u1", { remote: true });
    await verify("u1", tid, pid);
    ACTIONS.set("github.pr-create", async () => ({ ok: false, error: "github_422" }));
    try {
      const p = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid, openPullRequest: true });
      const a = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId: p.body.proposal.id });
      assert.equal(a.body.push.ok, true);
      assert.deepEqual(a.body.push.pull_request, { ok: false, error: "github_422" });
      assert.equal(listEvents(db, tid, "u1").at(-1).kind, "pushed");
    } finally { ACTIONS.delete("github.pr-create"); }
  });

  test("GitHub changed since the pull: a conflict, recorded as push_failed, nothing committed", async () => {
    const { pid, tid } = setup("u1", { remote: true });
    await verify("u1", tid, pid);
    gh.conflict = true;
    const p = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid });
    const a = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId: p.body.proposal.id });
    assert.equal(a.status, 409);
    assert.deepEqual(a.body.push.conflicts, ["src/total.js"]);
    assert.equal(gh.calls.filter((c) => c[0] === "file-commit").length, 0);
    assert.equal(listEvents(db, tid, "u1").at(-1).kind, "push_failed");
  });

  test("refuses: no GitHub remote, the base branch, a bad branch name, another ticket's proposal, files changed since verified", async () => {
    const local = setup();
    await verify("u1", local.tid, local.pid);
    assert.equal((await call("POST", `/api/concord-code/tickets/${local.tid}/push-proposal`, { projectId: local.pid })).body.error, "no_github_remote");

    const r = setup("u1", { remote: true });
    await verify("u1", r.tid, r.pid);
    assert.equal((await call("POST", `/api/concord-code/tickets/${r.tid}/push-proposal`, { projectId: r.pid, branchName: "main" })).body.error, "branch_is_base");
    assert.equal((await call("POST", `/api/concord-code/tickets/${r.tid}/push-proposal`, { projectId: r.pid, branchName: "../main" })).body.error, "invalid_branch_name");
    const p = await call("POST", `/api/concord-code/tickets/${r.tid}/push-proposal`, { projectId: r.pid });
    assert.equal((await call("POST", `/api/concord-code/tickets/${local.tid}/push-approve`, { proposalId: p.body.proposal.id })).body.error, "not_this_tickets_proposal");
    assert.equal((await call("POST", `/api/concord-code/tickets/${r.tid}/push-approve`, { proposalId: p.body.proposal.id }, "u2")).status, 404);
    code("u1", "files-write", { projectId: r.pid, path: PIN, content: PIN_SRC + "// edited\n" });
    assert.equal((await call("POST", `/api/concord-code/tickets/${r.tid}/push-proposal`, { projectId: r.pid })).body.error, "changed_since_verified");
    assert.equal(gh.calls.length, 0);
  });

  test("off unless the pipeline is on for the caller", async () => {
    const { pid, tid } = setup();
    for (const k of Object.keys(env)) delete env[k];
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/apply`, { projectId: pid })).status, 404);
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid })).status, 404);
  });
});
