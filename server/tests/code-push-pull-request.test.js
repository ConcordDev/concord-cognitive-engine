// An approved push can open a pull request, only when the member asked for one
// before approving and only after every file landed. GitHub is a fake: the
// connector gets an injected fetch, the governance gets a runMacro shim.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import registerCodeActions from "../domains/code.js";
import { _resetPushProposals } from "../lib/code-push-governance.js";
import { createGitHubPullRequest } from "../lib/connector-client.js";
import { persistConnectorToken } from "../lib/connector-tokens.js";
import { up as migrate331 } from "../migrations/331_connector_oauth_tokens.js";

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const call = (name, ctx, params) => ACTIONS.get(`code.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const ctxFor = (userId) => ({ actor: { userId }, userId });

const patch = { ok: true, result: { edits: [{ filename: "a.js", before: "a\n", after: "A\n", reason: "fix a" }], verification: { ok: true, files: [{ filename: "a.js", ok: true }] }, attemptsUsed: 1 } };

function shim({ commitOk = true, pr = { ok: true, result: { number: 12, url: "https://github.com/acme/w/pull/12" } } } = {}) {
  const calls = [];
  const runMacro = async (domain, name, params) => {
    calls.push({ domain, name, params });
    if (name === "branch-create") return { ok: true, result: { ref: `refs/heads/${params.branchName}` } };
    if (name === "file-get") return { ok: true, result: { sha: "s", content: "a\n" } };
    if (name === "file-commit") return commitOk ? { ok: true, result: { commitSha: "c1" } } : { ok: false, error: "commit_failed" };
    if (name === "pr-create") return typeof pr === "function" ? pr(params) : pr;
    throw new Error(`unexpected ${domain}.${name}`);
  };
  return { runMacro, calls };
}

async function createAndApprove(user, create, s) {
  const c = await call("push-proposal-create", ctxFor(user), { repo: "acme/w", ref: "main", branchName: "concord/fix-a", patch, ...create });
  assert.equal(c.ok, true, JSON.stringify(c));
  const a = await call("push-proposal-approve", { ...ctxFor(user), runMacro: s.runMacro }, { id: c.result.proposal.id });
  return { created: c.result.proposal, approved: a };
}

beforeEach(() => { _resetPushProposals(); globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

describe("open a pull request after an approved push", () => {
  it("opens the PR into the base branch from the new branch, and records GitHub's number and url", async () => {
    const s = shim();
    const { created, approved } = await createAndApprove("u1", { pullRequest: { title: "Fix a", body: "why" } }, s);
    assert.deepEqual(created.pullRequest, { title: "Fix a", into: "main" });
    assert.equal(approved.ok, true);
    assert.deepEqual(approved.pushResult.pullRequest, { ok: true, number: 12, url: "https://github.com/acme/w/pull/12" });
    const pr = s.calls.filter((c) => c.name === "pr-create");
    assert.equal(pr.length, 1);
    assert.deepEqual(pr[0].params, { repo: "acme/w", head: "concord/fix-a", base: "main", title: "Fix a", body: "why" });
    assert.equal(s.calls.at(-1).name, "pr-create", "the PR is opened only after the commits");
  });

  it("without the opt-in no PR is opened", async () => {
    const s = shim();
    const { created, approved } = await createAndApprove("u1", {}, s);
    assert.equal(created.pullRequest, null);
    assert.equal(approved.ok, true);
    assert.equal(approved.pushResult.pullRequest, undefined);
    assert.equal(s.calls.some((c) => c.name === "pr-create"), false);
    // A blank title is not an opt-in either.
    const t = shim();
    const blank = await createAndApprove("u2", { pullRequest: { title: "   " } }, t);
    assert.equal(blank.created.pullRequest, null);
    assert.equal(t.calls.some((c) => c.name === "pr-create"), false);
  });

  it("a push that did not fully land opens no PR", async () => {
    const s = shim({ commitOk: false });
    const { approved } = await createAndApprove("u1", { pullRequest: { title: "Fix a" } }, s);
    assert.equal(approved.ok, false);
    assert.equal(approved.result.proposal.status, "push_failed");
    assert.equal(s.calls.some((c) => c.name === "pr-create"), false);
  });

  it("GitHub refusing the PR keeps the push and records the refusal, never a PR", async () => {
    for (const pr of [{ ok: false, error: "github_422" }, { ok: true, result: { number: null, url: null } }, () => { throw new Error("boom"); }]) {
      _resetPushProposals();
      const { approved } = await createAndApprove("u1", { pullRequest: { title: "Fix a" } }, shim({ pr }));
      assert.equal(approved.ok, true, "the branch push itself succeeded");
      assert.equal(approved.result.proposal.status, "pushed");
      assert.equal(approved.pushResult.pullRequest.ok, false);
      assert.equal(approved.pushResult.pullRequest.number, undefined);
      assert.ok(approved.pushResult.pullRequest.error);
    }
  });
});

describe("createGitHubPullRequest (injected fetch)", () => {
  let db;
  beforeEach(() => { db = new Database(":memory:"); migrate331(db); persistConnectorToken(db, "u1", "github", { access_token: "at-1", scope: "repo" }); });
  afterEach(() => db.close());

  it("POSTs /repos/:repo/pulls with head, base, title and body, and returns GitHub's number", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => { seen.push({ url, init }); return { ok: true, status: 201, json: async () => ({ number: 7, html_url: "https://github.com/me/r/pull/7", state: "open", draft: false }) }; };
    const r = await createGitHubPullRequest(db, "u1", "me/r", { head: "fix", base: "main", title: "Fix", body: "b" }, { fetchImpl });
    assert.deepEqual(r, { ok: true, number: 7, url: "https://github.com/me/r/pull/7", state: "open", draft: false });
    assert.equal(seen[0].url, "https://api.github.com/repos/me/r/pulls");
    assert.equal(seen[0].init.method, "POST");
    assert.deepEqual(JSON.parse(seen[0].init.body), { title: "Fix", head: "fix", base: "main", body: "b", draft: false });
  });
  it("refuses bad input before any network call, and passes GitHub's refusal through", async () => {
    let n = 0;
    const fetchImpl = async () => { n++; return { ok: false, status: 422, json: async () => ({ message: "A pull request already exists" }) }; };
    assert.equal((await createGitHubPullRequest(db, "u1", "me/r", { head: "main", base: "main", title: "x" }, { fetchImpl })).reason, "head_is_base");
    assert.equal((await createGitHubPullRequest(db, "u1", "me/r", { head: "f", base: "main", title: " " }, { fetchImpl })).reason, "missing_title");
    assert.equal(n, 0);
    const r = await createGitHubPullRequest(db, "u1", "me/r", { head: "f", base: "main", title: "x" }, { fetchImpl });
    assert.equal(r.ok, false);
    assert.equal(n, 1);
  });
});
