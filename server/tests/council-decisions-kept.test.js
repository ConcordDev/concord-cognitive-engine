// What the brain council and the Atlas council decide outlives a restart, each
// person reads only their own sessions, and advice on a proposal stays advice.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

let says = "ANALYSIS: It is worth doing.\nVOTE: APPROVE\nCONFIDENCE: 90%";
let asked = 0;
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); }
    if (/4-brain cognitive council/.test(raw)) asked++;
    return res.end(`${JSON.stringify({ message: { role: "assistant", content: says }, done: true, done_reason: "stop" })}\n`);
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
const PORT = 17400 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-council-"));
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_FORCE_LISTEN: "true", PORT: String(PORT), CONCORD_AI_INTENSITY: "normal",
  CONCORD_RATE_LIMIT_BYPASS: "1", CONCORD_LOAD_SHED_ENABLED: "0", DATA_DIR: dir, DB_PATH: path.join(dir, "concord.db"),
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
});
delete process.env.CONCORD_NO_LISTEN;
const { __TEST__: T } = await import("../server.js");
const { createAtlasDtu } = await import("../emergent/atlas-store.js");
registerServerCleanExit(() => T);

let ana; let ben;
const call = async (user, method, route, body) => {
  const res = await fetch(`${BASE}${route}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` }, body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const signUp = async (username) => {
  const j = await call({}, "POST", "/api/auth/register", { username, email: `${username}@example.test`, password: "Council_12345!", dateOfBirth: "1990-01-01" });
  assert.ok(j.token && j.user?.id, JSON.stringify(j));
  return { token: j.token, id: j.user.id };
};
const admin = { db: T.db, actor: { userId: "root", role: "admin" } };
const macro = (name, input, ctx = admin) => T.runMacro("reflex", name, input, ctx);
/** Read the database the way a server that has just started would. */
const afterRestart = (code) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
  import Database from "better-sqlite3";
  import * as records from "./lib/council-records.js";
  const db = new Database(${JSON.stringify(process.env.DB_PATH)}, { readonly: true });
  console.log(JSON.stringify(${code}));
`], { cwd: path.join(import.meta.dirname, "..") }));

before(async () => {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* booting */ }
    assert.ok(i < 100, "server did not start");
    await new Promise((r) => { setTimeout(r, 300); });
  }
  for (const b of ["conscious", "subconscious", "utility", "repair"]) T.BRAIN[b].enabled = true;
  ana = await signUp("councilana");
  ben = await signUp("councilben");
});
after(() => { brain.close(); brain.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

test("a session and its votes are saved once, and can still be read after a restart", async () => {
  const { session } = await call(ana, "POST", "/api/council/deliberate", { question: "Should the garden open on Sundays?" });
  assert.equal(session.consensus, "approve");
  assert.equal(asked, 4, "one answer from each of the four members");
  assert.equal(T.db.prepare("SELECT COUNT(*) FROM brain_council_sessions").pluck().get(), 1);

  const kept = afterRestart(`records.getSession(db, ${JSON.stringify(session.id)})`);
  assert.deepEqual(kept.votes, { conscious: "approve", subconscious: "approve", utility: "approve", repair: "approve" });
  assert.equal(kept.opinions.repair.opinion, "It is worth doing.");
  assert.deepEqual([kept.question, kept.status, kept.consensus, kept.ownerId], ["Should the garden open on Sundays?", "complete", "approve", ana.id]);
});

test("each person reads only their own sessions", async () => {
  const mine = await call(ana, "GET", "/api/council/sessions");
  assert.equal(mine.total, 1);
  assert.equal((await call(ben, "GET", "/api/council/sessions")).total, 0);
  assert.equal((await call(ben, "GET", `/api/council/sessions/${mine.sessions[0].id}`)).status, 404);
  assert.equal((await call(ana, "GET", `/api/council/sessions/${mine.sessions[0].id}`)).session.consensus, "approve");
  assert.doesNotMatch(JSON.stringify(T.STATE.episodes || []), /garden open/, "the question isn't repeated in the shared episodes");
});

test("no answer from anyone is recorded as no decision", async () => {
  const was = says; says = "";
  const { session } = await call(ana, "POST", "/api/council/deliberate", { question: "Is anyone there?" });
  says = was;
  assert.deepEqual([session.status, session.consensus], ["unanswered", null]);
});

test("an admin can ask about a proposal: one session, and the proposal stays open", async () => {
  T.db.prepare("INSERT INTO council_proposals (id, title, body, status) VALUES ('prop:1', 'A new package has no record', 'left-pad was added', 'open')").run();
  asked = 0;
  const member = { db: T.db, actor: { userId: ana.id, role: "member" } };
  assert.notEqual((await macro("ask_council", { id: "prop:1" }, member))?.ok, true);
  assert.equal(asked, 0);

  const r = await macro("ask_council", { id: "prop:1" });
  assert.equal(r.recommendation, "approve", JSON.stringify(r));
  assert.equal(r.advisory, true);
  assert.equal(T.db.prepare("SELECT status FROM council_proposals WHERE id = 'prop:1'").pluck().get(), "open");
  assert.equal(afterRestart("records.sessionForProposal(db, 'prop:1')").id, r.sessionId);

  const again = await macro("ask_council", { id: "prop:1" });
  assert.equal(again.sessionId, r.sessionId);
  assert.equal(asked, 4, "asking twice doesn't call the members twice");
  assert.equal((await macro("ask_council", { id: "nope" })).reason, "proposal_not_found");
});

test("an Atlas council change is kept, under the name of whoever made it", async () => {
  const made = createAtlasDtu(T.STATE, {
    title: "Light in a vacuum", domainType: "empirical.physics", epistemicClass: "EMPIRICAL", tags: ["physics"],
    claims: [{ text: "Light speed is constant in a vacuum", claimType: "FACT", sources: [{ title: "Relativity", url: "https://example.test/rel", sourceTier: "SCHOLARLY" }] }],
    author: { userId: "u1", display: "U", isSystem: false },
  });
  const id = made.dtu.id;
  const r = await call(ana, "POST", "/api/atlas/council/request-sources", { dtuId: id, reason: "Needs a second source", actor: "somebody-else" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const kept = afterRestart(`records.listAtlasActions(db, { dtuId: ${JSON.stringify(id)} })`);
  assert.deepEqual(kept.actions.map((a) => [a.action, a.actor, a.reason]), [["REQUEST_SOURCES", ana.id, "Needs a second source"]]);
  const shown = await call(ana, "GET", `/api/atlas/council/actions?dtuId=${id}`);
  assert.deepEqual([shown.total, shown.actions.length], [1, 1]);
});

test("sessions are in a person's data download, and go when their account does", async () => {
  const { exportUserData, executeAccountDeletion } = await import("../lib/account-lifecycle.js");
  const own = () => T.db.prepare("SELECT COUNT(*) FROM brain_council_sessions WHERE owner_id = ?").pluck().get(ana.id);
  assert.equal(own(), 2);
  assert.match(JSON.stringify(exportUserData(T.db, ana.id)), /Should the garden open on Sundays/);
  executeAccountDeletion(T.db, ana.id);
  assert.equal(own(), 0);
});
