// A backend restart drops nothing Concord Code needs. The DB is a real file; a
// "restart" closes it, forgets every in-memory map (governance proposals, routes),
// reopens it and wires the proposal store the way server.js does at boot.
//   - lane results: the lane's proposed fix and the ticket status come back from
//     the DB (cc_ticket_events, migration 523), and the fix can still be taken;
//   - a pending push proposal (with its pull-request request) comes back from
//     migration 533's table, is approved once after the restart, and opens the PR.
// The brain and GitHub are fakes; nothing leaves the process.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import express from "express";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";
import { up as up533 } from "../../migrations/533_cc_push_proposals.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket } from "../../lib/concord-code/ledger.js";
import { createRun, getRun } from "../../lib/cockpit/run-store.js";
import { driveRun } from "../../lib/cockpit/engine.js";
import { makeExec } from "../../lib/cockpit/executor.js";
import { verifyStep } from "../../lib/cockpit/verifier.js";
import { tierGateForRun } from "../../lib/concord-code/tier-policy.js";
import { laneTick } from "../../lib/concord-code/lanes.js";
import { createBatchProposalStore } from "../../lib/concord-code/proposal-store.js";
import { setProposalStore, createProposal, getProposal, approveProposal, _resetPushProposals } from "../../lib/code-push-governance.js";
import registerCodeActions from "../../domains/code.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const LANES = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (name, params) => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: "u1" } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};

let dir, file, savedState, live = null;
before(() => { savedState = globalThis._concordSTATE; globalThis._concordSTATE = { dtus: new Map() }; dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-restart-")); file = path.join(dir, "concord.db"); });
after(async () => { await live?.stop(); setProposalStore(null); _resetPushProposals(); globalThis._concordSTATE = savedState; fs.rmSync(dir, { recursive: true, force: true }); });

/** Boot: open the file, run the migrations, attach the store, mount the routes. */
async function boot() {
  const db = new Database(file);
  up523(db);
  db.exec("CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)");
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(db);
  up533(db);
  setProposalStore(createBatchProposalStore(db));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env: { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "u1" }, lensAction: (k) => ACTIONS.get(k) });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-test-user": "u1" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  let stopped = false;
  live = { db, call, stop: async () => {
    if (stopped) return; stopped = true; live = null;
    server.closeAllConnections(); await new Promise((r) => server.close(r)); db.close(); setProposalStore(null); _resetPushProposals();
  } };
  return live;
}

async function pump(db, answers, now) {
  let i = 0;
  const chat = async () => ({ ok: true, text: answers[Math.min(i++, answers.length - 1)], tokensIn: 1, tokensOut: 1 });
  const t = laneTick(db, { createRun, env: LANES, now });
  for (const s of t.started) {
    const run = getRun(db, s.runId);
    const deps = { exec: makeExec({ db, userId: "u1", sessionId: null, runMacro: async () => ({ ok: false }), lensActions: new Map(), surface: run.surface, runId: run.id }), lensActions: new Map(), verify: verifyStep, tierGate: tierGateForRun(run), sleep: async () => {}, lane: { brainChat: chat } };
    await driveRun({ db, runId: run.id, owner: "test", deps, maxTicks: 30 });
  }
  laneTick(db, { createRun: () => ({ ok: false, reason: "not_now" }), env: LANES, now: now + 1 });
}

describe("a backend restart keeps lane results and push proposals", () => {
  test("lane results come back from the DB, and the lane's fix can be taken after the restart", async () => {
    let s = await boot();
    const pid = code("projects-create", { name: "shop" }).project.id;
    code("files-write", { projectId: pid, path: "src/total.js", content: BUGGY });
    code("git-stage", { projectId: pid });
    code("git-commit", { projectId: pid, message: "start" });
    assert.equal(openTicket(s.db, { userId: "u1", ticket: { id: "FIX", title: "Total ignores qty", repo_kind: "concord", repo_id: pid, suspected_area: ["src/total.js"], tier: "CHEAP" } }).ok, true);
    await pump(s.db, [JSON.stringify({ path: "src/total.js", content: FIXED, reason: "multiply by qty" })], 1_800_000_000);
    assert.equal(getTicket(s.db, "FIX", "u1").status, "FIXED_PENDING_VERIFY");
    await s.stop();

    s = await boot(); // restart
    const fix = await s.call("GET", "/api/concord-code/tickets/FIX/events");
    assert.equal(fix.status, 200);
    const lp = fix.body.events.filter((e) => e.kind === "lane_patch").map((e) => e.data.lane_patch);
    assert.deepEqual(lp.map((p) => [p.path, p.content, p.reason]), [["src/total.js", FIXED, "multiply by qty"]]);
    assert.equal(getTicket(s.db, "FIX", "u1").status, "FIXED_PENDING_VERIFY");
    const taken = await s.call("POST", "/api/concord-code/tickets/FIX/take-lane-fix", { projectId: pid });
    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    assert.equal(globalThis._concordSTATE.codeLens.files.get("u1").get(pid).get("src/total.js").content, FIXED);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM cc_ticket_events WHERE ticket_id = 'FIX' AND kind = 'lane_fix_taken'").get().n, 1);
    await s.stop();
  });

  test("a pending push proposal survives, is approved once after the restart, and opens its pull request", async () => {
    let s = await boot();
    const p = createProposal({ userId: "u1", repo: "acme/shop", baseRef: "main", branchName: "concord-code/fix", edits: [{ filename: "src/total.js", before: BUGGY, after: FIXED, reason: "fix" }], pullRequest: { title: "Fix total", body: "b" } });
    assert.equal(p.durable, true);
    await s.stop();

    s = await boot(); // restart
    const row = s.db.prepare("SELECT user_id, status FROM cc_push_proposals WHERE id = ?").get(p.id);
    assert.deepEqual({ ...row }, { user_id: "u1", status: "pending" });
    assert.deepEqual(getProposal(p.id, "u1").pullRequest, { title: "Fix total", into: "main" });
    const calls = [];
    const runMacro = async (_d, name, params) => {
      calls.push(name);
      if (name === "branch-create") return { ok: true };
      if (name === "file-get") return { ok: true, result: { content: BUGGY, sha: "s1" } };
      if (name === "file-commit") return { ok: true, result: { commitSha: "c1" } };
      if (name === "pr-create") return { ok: true, result: { number: 7, url: "https://github.com/acme/shop/pull/7", head: params.head } };
      return { ok: false, error: "unexpected" };
    };
    const [a, b] = await Promise.all([approveProposal(p.id, "u1", runMacro, {}), approveProposal(p.id, "u1", runMacro, {})]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
    assert.deepEqual(calls, ["branch-create", "file-get", "file-commit", "pr-create"]);
    const stored = JSON.parse(s.db.prepare("SELECT proposal_json FROM cc_push_proposals WHERE id = ?").get(p.id).proposal_json);
    assert.equal(stored.status, "pushed");
    assert.deepEqual(stored.pushResult.pullRequest, { ok: true, number: 7, url: "https://github.com/acme/shop/pull/7" });
    await s.stop();
  });
});
