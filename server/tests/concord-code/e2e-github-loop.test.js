// Concord Code end to end, with GitHub mocked at the network edge and nothing else:
//   connect GitHub (OAuth authorize → callback → token stored)
//   → pull the repo into a project (code.github-import over the real connector client)
//   → request → plan → start a ticket
//   → a lane writes the fix (real cockpit engine, fake brain)
//   → the member takes the fix in
//   → the pin runs on the device (the device report is supplied, as the browser sends it)
//   → VERIFIED with a signed receipt
//   → push proposal with a pull request → approve → branch, commit, PR opened.
// And the repo-picker path: a request planned straight from a GitHub repo is
// imported into a Concord project when its tickets start, so lanes take it.
//
// What is fake: the GitHub API and its token endpoint (a recorded in-process
// GitHub, reached through globalThis.fetch), DNS for api.github.com (answers a
// public address so the SSRF guard runs for real), the planner and lane models,
// and the device. Every route, macro, ledger write and connector call is the
// real code. Each step asserts both the API response and the DB.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import Database from "better-sqlite3";
import { up as up331 } from "../../migrations/331_connector_oauth_tokens.js";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";
import { up as up533 } from "../../migrations/533_cc_push_proposals.js";
import registerConnectorOAuthRoutes from "../../routes/connector-oauth.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { getConnectorToken } from "../../lib/connector-tokens.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";
import { createRun, getRun } from "../../lib/cockpit/run-store.js";
import { driveRun } from "../../lib/cockpit/engine.js";
import { makeExec } from "../../lib/cockpit/executor.js";
import { verifyStep } from "../../lib/cockpit/verifier.js";
import { tierGateForRun } from "../../lib/concord-code/tier-policy.js";
import { laneTick } from "../../lib/concord-code/lanes.js";
import { createBatchProposalStore } from "../../lib/concord-code/proposal-store.js";
import { setProposalStore, _resetPushProposals } from "../../lib/code-push-governance.js";
import registerCodeActions from "../../domains/code.js";
import registerGithubActions from "../../domains/github.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "u_owner";
const REPO = "acme/shop";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN = "src/total.pin.test.js";
const PIN_SRC = "import { total } from './total.js';\ntest('qty counts', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";
const ROUTE_ENV = { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: USER };
const LANE_ENV = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const PLAN = JSON.stringify({ tickets: [{ key: "t1", title: "Total ignores qty", severity: "high", suspected_area: ["src/total.js"], repro: "total([{price:2,qty:3}]) is 2", root_cause_group: "cart", pin: { path: PIN, assertion: "total is 6" } }] });

// ── The stand-in GitHub ─────────────────────────────────────────────────────
const gh = { files: { "src/total.js": BUGGY, [PIN]: PIN_SRC, "README.md": "# shop\n" }, calls: [], branches: {}, commits: [], pulls: [], tokenExchanges: 0, authHeaders: new Set() };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
async function fakeGitHub(url, init = {}) {
  const u = new URL(url);
  const method = (init.method || "GET").toUpperCase();
  gh.calls.push(`${method} ${u.pathname}`);
  gh.authHeaders.add(new Headers(init.headers).get("authorization"));
  const p = u.pathname.replace(`/repos/${REPO}`, "");
  if (method === "GET" && p === "") return json({ full_name: REPO, default_branch: "main", private: true });
  if (method === "GET" && p === "/git/trees/main") return json({ sha: "tree1", truncated: false, tree: Object.entries(gh.files).map(([path, c]) => ({ path, type: "blob", size: c.length })) });
  if (method === "GET" && p.startsWith("/contents/")) {
    const file = decodeURIComponent(p.slice("/contents/".length));
    const ref = u.searchParams.get("ref") || "main";
    const content = gh.branches[ref]?.[file] ?? gh.files[file];
    if (content == null) return json({ message: "Not Found" }, 404);
    return json({ type: "file", path: file, sha: sha(content), size: content.length, encoding: "base64", content: Buffer.from(content).toString("base64") });
  }
  if (method === "GET" && p === "/commits/main") return json({ sha: "base-sha-1" });
  if (method === "POST" && p === "/git/refs") {
    const b = JSON.parse(init.body);
    gh.branches[b.ref.replace("refs/heads/", "")] = {};
    return json({ ref: b.ref, object: { sha: b.sha } }, 201);
  }
  if (method === "PUT" && p.startsWith("/contents/")) {
    const file = decodeURIComponent(p.slice("/contents/".length));
    const b = JSON.parse(init.body);
    const now = gh.branches[b.branch]?.[file] ?? gh.files[file];
    if (now != null && b.sha !== sha(now)) return json({ message: "sha mismatch" }, 409);
    gh.branches[b.branch][file] = Buffer.from(b.content, "base64").toString("utf8");
    gh.commits.push({ branch: b.branch, file, message: b.message });
    return json({ content: { path: file, sha: sha(gh.branches[b.branch][file]) }, commit: { sha: `commit-${gh.commits.length}` } });
  }
  if (method === "POST" && p === "/pulls") {
    const b = JSON.parse(init.body);
    gh.pulls.push(b);
    return json({ number: 42, html_url: `https://github.com/${REPO}/pull/42`, state: "open", draft: false }, 201);
  }
  return json({ message: `unexpected ${method} ${u.pathname}` }, 500);
}
// The OAuth token endpoint, handed to the OAuth routes the way production hands them fetch.
async function fakeTokenEndpoint(url, init = {}) {
  assert.equal(url, "https://github.com/login/oauth/access_token");
  gh.tokenExchanges++;
  const body = new URLSearchParams(String(init.body));
  assert.equal(body.get("code"), "gh-code-1");
  return json({ access_token: "gho_test_only", token_type: "bearer", scope: "repo" });
}

// ── Test harness ────────────────────────────────────────────────────────────
const ACTIONS = new Map();
const reg = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
registerCodeActions(reg);
registerGithubActions(reg);

let db, server, base;
const saved = {};
async function call(method, url, body, { redirect = "follow" } = {}) {
  const r = await fetch(base + url, { method, redirect, headers: { "content-type": "application/json", "x-test-user": USER }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch { /* a redirect */ }
  return { status: r.status, body: parsed, location: r.headers.get("location") };
}
/** The lens-action runner, as server.js builds ctx for /api/lens/run: actor, db and runMacro. */
function lens(domain, name, input) {
  const ctx = { actor: { userId: USER }, userId: USER, db };
  ctx.runMacro = (d, n, p, c) => ACTIONS.get(`${d}.${n}`)(c || ctx, { id: null, data: {}, meta: {} }, p);
  return ACTIONS.get(`${domain}.${name}`)(ctx, { id: null, data: {}, meta: {} }, input);
}
const events = async (tid) => (await call("GET", `/api/concord-code/tickets/${tid}/events`)).body.events;

before(async () => {
  saved.fetch = globalThis.fetch;
  saved.lookup = dns.lookup;
  saved.state = globalThis._concordSTATE;
  saved.env = { GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET, CONCORD_RECEIPT_SIGNING_KEY: process.env.CONCORD_RECEIPT_SIGNING_KEY };
  process.env.GITHUB_CLIENT_ID = "test-client";
  process.env.GITHUB_CLIENT_SECRET = "test-secret";
  process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  // api.github.com resolves to a public address so the SSRF guard passes on its own terms;
  // the connection itself lands on the stand-in GitHub, never the network.
  dns.lookup = async (host, opts) => (host === "api.github.com" ? (opts?.all ? [{ address: "140.82.112.6", family: 4 }] : { address: "140.82.112.6", family: 4 }) : saved.lookup(host, opts));
  const loopback = saved.fetch;
  globalThis.fetch = (url, init) => (String(url).startsWith("https://api.github.com/") ? fakeGitHub(String(url), init) : loopback(url, init));

  db = new Database(":memory:");
  up331(db);
  up523(db);
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(db);
  up533(db);
  db.exec("CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)");
  setProposalStore(createBatchProposalStore(db));
  _resetPushProposals();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  registerConnectorOAuthRoutes(app, { db, fetchImpl: fakeTokenEndpoint });
  mountConcordCodeRoutes({ app, db, env: { ...ROUTE_ENV }, model: () => async () => PLAN, lensAction: (k) => ACTIONS.get(k) });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.closeAllConnections?.();
  await new Promise((r) => (server ? server.close(r) : r()));
  globalThis.fetch = saved.fetch;
  dns.lookup = saved.lookup;
  globalThis._concordSTATE = saved.state;
  for (const [k, v] of Object.entries(saved.env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  resetSigningKeyCache();
  setProposalStore(null);
  _resetPushProposals();
  db?.close();
});

describe("Concord Code end to end against a mocked GitHub", () => {
  let pid, tid, proposalId;

  test("1. connect: OAuth authorize → callback stores the member's GitHub token", async () => {
    const start = await call("GET", "/api/oauth/github/authorize?scopes=repo&redirect=/lenses/code", null, { redirect: "manual" });
    assert.equal(start.status, 302);
    const consent = new URL(start.location);
    assert.equal(consent.origin + consent.pathname, "https://github.com/login/oauth/authorize");
    const state = consent.searchParams.get("state");
    assert.ok(state);
    const done = await call("GET", `/api/oauth/github/authorize/callback?code=gh-code-1&state=${state}`, null, { redirect: "manual" });
    assert.equal(done.status, 302);
    assert.equal(new URL(done.location, "http://x").searchParams.get("connector"), "connected");
    assert.equal(gh.tokenExchanges, 1);
    // DB: one stored token for this member, and it is the one GitHub issued.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM connector_oauth_tokens WHERE user_id = ?").get(USER).n, 1);
    assert.equal(getConnectorToken(db, USER, "github")?.access_token, "gho_test_only");
    // API: the member's connector status says GitHub is connected.
    const st = await call("GET", "/api/oauth/connector-status");
    assert.equal(st.status, 200);
    assert.ok(st.body.connectors.find((c) => c.id === "github" && /connected/.test(String(c.status))), JSON.stringify(st.body.connectors));
    // A replayed state is refused.
    const again = await call("GET", `/api/oauth/github/authorize/callback?code=gh-code-1&state=${state}`, null, { redirect: "manual" });
    assert.equal(new URL(again.location, "http://x").searchParams.get("reason"), "invalid_state");
  });

  test("2. pull: the repo comes into a project through the connected account", async () => {
    const r = await lens("code", "github-import", { repo: REPO });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.imported, 3);
    pid = r.result.project.id;
    // Every GitHub call carried the member's own token, nothing else.
    assert.deepEqual([...gh.authHeaders], ["bearer gho_test_only"]);
    assert.ok(gh.calls.includes(`GET /repos/${REPO}/git/trees/main`));
    const files = globalThis._concordSTATE.codeLens.files.get(USER).get(pid);
    assert.equal(files.get("src/total.js").content, BUGGY);
    // What was pulled is the project's first commit: the "old code" a pin must fail on.
    const log = (await lens("code", "git-log", { projectId: pid })).result.log;
    assert.equal(log.length, 1);
    assert.equal(log[0].message, `Imported ${REPO} @ main`);
    assert.equal(log[0].id, r.result.commit.id);
    assert.deepEqual(log[0].tree, { ...gh.files });
    const st = await lens("code", "git-status", { projectId: pid });
    assert.equal(st.ok, true);
    assert.deepEqual([st.result.staged, st.result.modified].map((x) => x?.length ?? 0), [0, 0], "nothing is left looking changed");
  });

  test("3. ticket: request → plan → start opens one ticket on the project", async () => {
    const rq = await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: pid, request: "The cart total ignores quantity" });
    assert.equal(rq.status, 200, JSON.stringify(rq.body));
    const plan = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/plan`, { files: Object.keys(gh.files).map((p) => ({ path: p })) });
    assert.equal(plan.body.ok, true, JSON.stringify(plan.body));
    assert.equal(plan.body.tickets.length, 1);
    const st = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/start`, { tickets: [{ id: plan.body.tickets[0].id, title: "Total ignores qty" }] });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    tid = st.body.opened[0];
    const row = db.prepare("SELECT status, user_id, data_json FROM cc_tickets WHERE id = ?").get(tid);
    assert.equal(row.status, "OPEN");
    assert.equal(row.user_id, USER);
    assert.equal(JSON.parse(row.data_json).repo_id, pid);
    const list = await call("GET", `/api/concord-code/requests/${rq.body.request.id}/tickets`);
    assert.deepEqual(list.body.tickets.map((t) => [t.id, t.status]), [[tid, "OPEN"]]);
  });

  test("4. lane fix: a lane reads the file and proposes the fix; the project is untouched", async () => {
    const tick = laneTick(db, { createRun, env: LANE_ENV, now: 1_800_000_000 });
    const s = tick.started.find((x) => x.ticketId === tid);
    assert.ok(s, JSON.stringify(tick));
    const run = getRun(db, s.runId);
    let asked = 0;
    const brainChat = async () => { asked++; return { ok: true, text: JSON.stringify({ path: "src/total.js", content: FIXED, reason: "multiply by qty" }) }; };
    await driveRun({ db, runId: run.id, owner: "e2e", maxTicks: 20, deps: {
      exec: makeExec({ db, userId: USER, runMacro: async () => ({ ok: false }), lensActions: new Map(), surface: run.surface, runId: run.id }),
      lensActions: new Map(), verify: verifyStep, tierGate: tierGateForRun(run), sleep: async () => {}, lane: { brainChat },
    } });
    laneTick(db, { createRun: () => ({ ok: false, reason: "not_now" }), env: LANE_ENV, now: 1_800_000_001 });
    assert.equal(asked, 1);
    assert.equal(db.prepare("SELECT status FROM cc_tickets WHERE id = ?").get(tid).status, "FIXED_PENDING_VERIFY");
    const lp = (await events(tid)).filter((e) => e.kind === "lane_patch");
    assert.deepEqual(lp.map((e) => [e.data.lane_patch.path, e.data.lane_patch.content]), [["src/total.js", FIXED]]);
    assert.equal(globalThis._concordSTATE.codeLens.files.get(USER).get(pid).get("src/total.js").content, BUGGY);
  });

  test("5. accept: the member takes the lane's fix into the project", async () => {
    const r = await call("POST", `/api/concord-code/tickets/${tid}/take-lane-fix`, { projectId: pid });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.taken.paths, ["src/total.js"]);
    assert.equal(r.body.ticket.status, "FIXED_PENDING_VERIFY", "taking a fix verifies nothing");
    assert.equal(globalThis._concordSTATE.codeLens.files.get(USER).get(pid).get("src/total.js").content, FIXED);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cc_ticket_events WHERE ticket_id = ? AND kind = 'lane_fix_taken'").get(tid).n, 1);
  });

  test("6. pin on the device: VERIFIED only with the signed receipt", async () => {
    const j = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, { projectId: pid, path: "src/total.js", pinPath: PIN });
    assert.equal(j.status, 200, JSON.stringify(j.body));
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token })).status, 200);
    const device = { execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: PIN, patchHash: j.body.patchHash, elapsedMs: 5,
      pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 } };
    const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device });
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal(rc.body.ticket.status, "VERIFIED");
    assert.ok(rc.body.receipt?.signature?.digest);
    assert.equal(db.prepare("SELECT status FROM cc_tickets WHERE id = ?").get(tid).status, "VERIFIED");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cc_ticket_events WHERE ticket_id = ? AND kind = 'receipt'").get(tid).n, 1);
  });

  test("6b. the project's tests on the device: no push until the batch suite passed, then the batch is ready", async () => {
    const refused = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid, openPullRequest: true });
    assert.deepEqual([refused.status, refused.body.error, refused.body.batch_status], [409, "suite_not_passed", "held"]);
    const batchId = db.prepare("SELECT batch_id FROM cc_tickets WHERE id = ?").get(tid).batch_id;
    const j = await call("POST", `/api/concord-code/batches/${batchId}/suite-job`, { edits: [{ path: "src/total.js", content: FIXED }], context: [{ path: PIN, content: PIN_SRC }], testFiles: [PIN], language: "javascript" });
    assert.equal(j.status, 200, JSON.stringify(j.body));
    const device = { execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash: j.body.patchHash, total: 1, passed: 1, failed: 0, elapsedMs: 5 };
    const r = await call("POST", `/api/concord-code/batches/${batchId}/suite-report`, { jobId: j.body.job.id, report: device });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.status, r.body.verdict], ["ready", "passed"], "a ticket already VERIFIED by its pin still lets the suite settle");
    assert.equal(db.prepare("SELECT status FROM cc_tickets WHERE id = ?").get(tid).status, "VERIFIED");
  });

  test("7. push proposal with a pull request: nothing reaches GitHub until it is approved", async () => {
    const before = gh.calls.length;
    const r = await call("POST", `/api/concord-code/tickets/${tid}/push-proposal`, { projectId: pid, openPullRequest: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    proposalId = r.body.proposal.id;
    assert.deepEqual(r.body.proposed.paths, ["src/total.js"], "the pin test is unchanged from GitHub, so only the fix is pushed");
    assert.deepEqual(r.body.proposed.pull_request, { title: `Total ignores qty (${tid})`, into: "main" });
    assert.equal(r.body.proposal.durable, true);
    assert.equal(gh.calls.length, before, "a proposal is not a push");
    const row = db.prepare("SELECT user_id, status FROM cc_push_proposals WHERE id = ?").get(proposalId);
    assert.deepEqual({ ...row }, { user_id: USER, status: "pending" });
  });

  test("8. approve: the branch is made, the fix committed against GitHub's content, and the PR opened", async () => {
    const r = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const branch = `concord-code/${tid.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`;
    // GitHub (mocked) saw exactly: branch from main, one commit on it, one PR into main.
    assert.deepEqual(Object.keys(gh.branches), [branch]);
    assert.deepEqual(gh.commits.map((c) => [c.branch, c.file]), [[branch, "src/total.js"]]);
    assert.equal(gh.branches[branch]["src/total.js"], FIXED);
    assert.equal(gh.files["src/total.js"], BUGGY, "main is untouched");
    assert.equal(gh.pulls.length, 1);
    assert.equal(gh.pulls[0].head, branch);
    assert.equal(gh.pulls[0].base, "main");
    assert.match(gh.pulls[0].body, /passed on this fix when it ran on the member's device/);
    // API: the response names the PR.
    assert.equal(r.body.push.ok, true);
    assert.deepEqual(r.body.push.committed.map((c) => c.path), ["src/total.js"]);
    assert.deepEqual(r.body.push.pull_request, { ok: true, number: 42, url: `https://github.com/${REPO}/pull/42` });
    // DB: the proposal row is pushed with the PR, and the ticket's ledger says so.
    const stored = JSON.parse(db.prepare("SELECT proposal_json FROM cc_push_proposals WHERE id = ?").get(proposalId).proposal_json);
    assert.equal(stored.status, "pushed");
    assert.deepEqual(stored.pushResult.pullRequest, { ok: true, number: 42, url: `https://github.com/${REPO}/pull/42` });
    const pushed = (await events(tid)).filter((e) => e.kind === "pushed");
    assert.equal(pushed.length, 1);
    assert.equal(JSON.stringify(pushed[0].data).includes(`https://github.com/${REPO}/pull/42`), true);
    // A second approval pushes nothing more.
    const twice = await call("POST", `/api/concord-code/tickets/${tid}/push-approve`, { proposalId });
    assert.notEqual(twice.status, 200);
    assert.equal(gh.pulls.length, 1);
    assert.equal(gh.commits.length, 1);
  });

  test("9. repo picker: tickets planned from a GitHub repo start on a project imported from it, and a lane takes them", async () => {
    const projectsBefore = globalThis._concordSTATE.codeLens.projects.get(USER).length;
    const rq = await call("POST", "/api/concord-code/requests", { repoKind: "github", repoRef: `${REPO}@main tree:tree1`, request: "The cart total ignores quantity" });
    assert.equal(rq.status, 200, JSON.stringify(rq.body));
    const plan = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/plan`, { files: Object.keys(gh.files).map((p) => ({ path: p })) });
    assert.equal(plan.body.ok, true, JSON.stringify(plan.body));
    const st = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/start`, { tickets: [{ id: plan.body.tickets[0].id, title: "Total ignores qty (from GitHub)" }] });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    // API: the response names the project the repo was imported into.
    const imp = st.body.imported;
    assert.equal(imp.from, `${REPO}@main`);
    assert.equal(imp.files, 3);
    assert.notEqual(imp.project.id, pid, "a new project, not the one from step 2");
    assert.equal(globalThis._concordSTATE.codeLens.projects.get(USER).length, projectsBefore + 1);
    // The project holds GitHub's files as its first commit, through the member's own token.
    const log = (await lens("code", "git-log", { projectId: imp.project.id })).result.log;
    assert.deepEqual(log.map((c) => c.message), [`Imported ${REPO} @ main`]);
    assert.deepEqual(log[0].tree, { ...gh.files, "src/total.js": BUGGY });
    assert.deepEqual([...gh.authHeaders], ["bearer gho_test_only"]);
    // DB: the request and the ticket point at the Concord project, not the GitHub ref.
    assert.deepEqual({ ...db.prepare("SELECT repo_kind, repo_ref FROM cc_requests WHERE id = ?").get(rq.body.request.id) }, { repo_kind: "concord", repo_ref: imp.project.id });
    const t2 = st.body.opened[0];
    const data = JSON.parse(db.prepare("SELECT data_json FROM cc_tickets WHERE id = ?").get(t2).data_json);
    assert.equal(data.repo_kind, "concord");
    assert.equal(data.repo_id, imp.project.id);
    assert.equal(data.imported_from, `${REPO}@main`);
    // A lane claims it (a GitHub-kind ticket would be queued as concord_projects_only).
    const tick = laneTick(db, { createRun, env: LANE_ENV, now: 1_800_000_100 });
    assert.ok(tick.started.find((x) => x.ticketId === t2), JSON.stringify(tick));
    assert.ok(!(tick.queued || []).find((x) => x.ticketId === t2 && x.reason === "concord_projects_only"));
  });

  test("10. repo picker: a failed import starts nothing and says why", async () => {
    const rq = await call("POST", "/api/concord-code/requests", { repoKind: "github", repoRef: "acme/gone@main tree:x", request: "Fix it" });
    const plan = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/plan`, { files: Object.keys(gh.files).map((p) => ({ path: p })) });
    assert.equal(plan.body.ok, true, JSON.stringify(plan.body));
    const ticketsBefore = db.prepare("SELECT COUNT(*) AS n FROM cc_tickets").get().n;
    const st = await call("POST", `/api/concord-code/requests/${rq.body.request.id}/start`, { tickets: [{ id: plan.body.tickets[0].id, title: "x" }] });
    assert.equal(st.status, 409);
    assert.equal(st.body.error, "import_failed");
    assert.equal(typeof st.body.reason, "string");
    assert.notEqual(st.body.reason, "import_failed", `the GitHub reason is passed through: ${JSON.stringify(st.body)}`);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cc_tickets").get().n, ticketsBefore);
    assert.equal(db.prepare("SELECT repo_kind FROM cc_requests WHERE id = ?").get(rq.body.request.id).repo_kind, "github");
  });
});
