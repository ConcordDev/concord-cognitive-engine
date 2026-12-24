// The Lab with other people and other products in it: who signed is named
// truthfully, a witness can open the page they were asked to sign, a run is
// traced to its stock, and a ConKay design is tested and answered.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerLabActions from "../domains/lab.js";
import { askFirst } from "../lib/ask-first.js";
import { endpointOf } from "../lib/lab-bench.js";
import { checkBuild, saveBuild, measurementsForBuild } from "../lib/conkay/build/index.js";
import { up as orgs } from "../migrations/383_world_organizations.js";
import { up as builds } from "../migrations/518_conkay_builds.js";
import { up as measurements } from "../migrations/543_conkay_build_measurements.js";

const actions = new Map();
registerLabActions((d, n, h) => actions.set(n, h));
let db;
const as = (id) => (name, params = {}) => actions.get(name)({ db, userId: id, actor: { userId: id, username: id.slice(2) } }, { data: {} }, params);
const ada = as("u_ada"), ben = as("u_ben"), cyn = as("u_cyn");
beforeEach(() => {
  globalThis._concordSTATE = {};
  db = new Database(":memory:");
  orgs(db); builds(db); measurements(db);
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, email TEXT)");
  for (const n of ["ada", "ben", "cyn"]) db.prepare("INSERT INTO users VALUES (?, ?, ?)").run(`u_${n}`, n, `${n}@example.com`);
});
const page = (who = ada, extra = {}) => who("notebook-create", { title: "Titration", body: "20.91 mL", ...extra }).result.entry.id;
const bells = (id) => [...(globalThis._concordSTATE._social?.notifications?.get(id) || [])];

test("everyone sees the real signer and the real witness, not themselves", () => {
  const orgId = ada("org-create", { name: "Lab" }).result.organization.id;
  ben("org-join", { orgId }); cyn("org-join", { orgId });
  assert.deepEqual(ada("org-members", { orgId }).result.members.map((m) => [m.userId, m.you, m.tier]), [["ada", true, "pi"], ["ben", false, "guest"], ["cyn", false, "guest"]]);
  assert.equal(ada("org-set-role", { orgId, username: "@Ben", tier: "tech" }).ok, true, "by username, which is all the screen can show");
  const id = page(ada, { orgId });
  ada("notebook-sign", { orgId, id, role: "author" });
  assert.equal(ben("notebook-list", { orgId }).result.entries[0].signedBy, "ada");
  assert.equal(cyn("notebook-sign", { orgId, id, role: "witness" }).ok, false, "a guest reads, and does not sign");
  assert.equal(ben("notebook-sign", { orgId, id, role: "witness" }).ok, true);
  for (const who of [ada, ben, cyn]) {
    const e = who("notebook-list", { orgId }).result.entries[0];
    assert.deepEqual([e.signedBy, e.witnessedBy], ["ada", "ben"]);
  }
});

test("a witness is asked by name, told, and can open and sign only that page", () => {
  const id = page(), other = page();
  assert.equal(ada("notebook-witness-request", { id, witness: "ben" }).ok, false, "a draft has nothing to witness");
  for (const x of [id, other]) ada("notebook-sign", { id: x });
  assert.equal(ada("notebook-witness-request", { id }).error, "witness_required");
  assert.match(ada("notebook-witness-request", { id, witness: "nobody" }).error, /doesn't have a Concord account/);
  assert.match(ada("notebook-witness-request", { id, witness: "ben@example.com" }).error, /doesn't have/, "an email never says whether it has an account");
  assert.equal(ada("notebook-witness-request", { id, witness: "ada" }).ok, false);
  assert.equal(ben("notebook-sign", { id, role: "witness" }).ok, false, "not asked yet");
  const asked = ada("notebook-witness-request", { id, witness: "ben", note: "endpoint please" }).result;
  assert.deepEqual([asked.told, asked.entry.witness, asked.alreadyRequested], [1, "ben", false]);
  assert.equal(bells("u_ben").length, 1);
  assert.equal(cyn("notebook-witness-inbox").result.entries.length, 0);
  const inbox = ben("notebook-witness-inbox").result;
  assert.deepEqual([inbox.waiting, inbox.entries[0].body, inbox.entries[0].author, inbox.entries[0].canWitness], [1, "20.91 mL", "ada", true]);
  assert.doesNotMatch(JSON.stringify(inbox), /u_(ada|ben|cyn)/, "no account ids leave the server");
  assert.equal(ben("notebook-sign", { id: other, role: "witness" }).ok, false);
  assert.equal(ben("notebook-update", { id, body: "changed" }).ok, false);
  assert.equal(ben("notebook-sign", { id, role: "witness" }).ok, true);
  assert.equal(ben("notebook-witness-inbox").result.waiting, 0);
  assert.equal(bells("u_ada").length, 1, "the signer is told");
});

test("asking someone else takes the page away from the first person", () => {
  const id = page(); ada("notebook-sign", { id });
  ada("notebook-witness-request", { id, witness: "ben" });
  assert.equal(ada("notebook-witness-request", { id, witness: "cyn" }).result.alreadyRequested, true);
  assert.equal(ben("notebook-witness-inbox").result.entries.length, 0);
  assert.equal(ben("notebook-sign", { id, role: "witness" }).ok, false);
  assert.equal(cyn("notebook-sign", { id, role: "witness" }).ok, true);
});

test("a changed page shows its seal is broken and cannot be witnessed; additions sit beside it", () => {
  const id = page(); ada("notebook-sign", { id });
  assert.equal(ada("notebook-addendum", { id, text: "Burette was class B." }).result.entry.addenda[0].by, "ada");
  assert.equal(ada("notebook-list").result.entries[0].sealHolds, true);
  ada("notebook-witness-request", { id, witness: "ben" });
  globalThis._concordSTATE.labLens.notebook.get("u_ada")[0].body = "19.00 mL";
  assert.equal(ada("notebook-list").result.entries[0].sealHolds, false);
  assert.match(ben("notebook-sign", { id, role: "witness" }).error, /not the ones that were signed/);
});

test("a run keeps the lot it used, a corrected reading keeps the old one, and both reach the page", () => {
  const item = ada("inventory-add", { name: "NaOH", quantity: 100, unit: "mL", lot: "N-1" }).result.item;
  const p = ada("protocol-create", { name: "Titrate", steps: [{ text: "Fill", durationMinutes: 5, critical: true, why: "No bubbles" }, "Read"] }).result.protocol;
  assert.deepEqual(p.steps[0], { order: 1, text: "Fill", durationMinutes: 5, critical: true, why: "No bubbles" });
  assert.equal(ada("protocol-revise", { id: p.id, steps: [] }).ok, false);
  const runId = ada("protocol-run", { id: p.id }).result.run.id;
  assert.match(ada("run-use-stock", { runId, itemId: item.id, amount: 101 }).error, /only 100 mL left/);
  assert.equal(ben("run-use-stock", { runId, itemId: item.id, amount: 1 }).ok, false);
  assert.equal(ada("run-use-stock", { runId, itemId: item.id, amount: 25.5 }).result.item.quantity, 74.5);
  ada("protocol-run-step", { runId, reading: "0.5 mL" });
  assert.equal(ada("run-amend-reading", { runId, order: 1, reading: "0.05 mL" }).ok, false, "a correction needs its reason");
  ada("run-amend-reading", { runId, order: 1, reading: "0.05 mL", reason: "missed a zero" });
  assert.equal(ada("run-write-up", { runId }).ok, false);
  ada("protocol-run-step", { runId, reading: "20.91 mL" });
  const { entry } = ada("run-write-up", { runId }).result;
  for (const words of ["25.5 mL NaOH, lot N-1", "reading 0.05 mL", 'corrected from "0.5 mL": missed a zero', "reading 20.91 mL"]) assert.ok(entry.body.includes(words), words);
  assert.equal(entry.runId, runId);
  assert.equal(ada("run-write-up", { runId }).result.existing, true);
  assert.equal(ada("run-amend-reading", { runId, order: 2, reading: "1", reason: "x" }).ok, false, "written up, so it is closed");
});

test("the endpoint is where the curve really turns, and is not claimed before that", () => {
  // y = 7 + 3·atan((x − 20)·4): symmetric about 20, so the exact answer is 20
  const at = (x) => ({ x, y: 7 + 3 * Math.atan((x - 20) * 4) });
  const xs = [0, 5, 10, 15, 18, 19, 19.5, 20.5, 21, 22, 25];
  const e = endpointOf(xs.map(at));
  assert.equal(e.found, true); assert.ok(Math.abs(e.x - 20) < 1e-6, String(e.x));
  assert.equal(endpointOf(xs.slice(0, 4).map(at)).found, false);
  assert.equal(endpointOf([0, 1, 2, 3, 4, 5].map((x) => ({ x, y: 2 * x }))).found, false, "a straight line has none");
  assert.equal(endpointOf(xs.slice(0, 6).map(at)).found, false, "still climbing at the last point");
  const runId = ada("protocol-run", { id: ada("protocol-create", { name: "T", steps: ["a"] }).result.protocol.id }).result.run.id;
  assert.equal(ada("run-log-point", { runId, x: "", y: 3 }).ok, false);
  assert.equal(ada("run-log-point", { runId, x: "1e999", y: 3 }).ok, false);
  for (const x of xs) ada("run-log-point", { runId, ...at(x) });
  const struck = ada("run-log-point", { runId, strike: 7 }).result;
  assert.equal(struck.run.points.length, xs.length, "a struck point stays on the record");
  assert.equal(struck.run.points[7].struck, true);
});

test("a ConKay design is tested in the Lab and the answers land on the design", async () => {
  const ir = { design: { id: "arm", name: "wall arm" }, nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, "-100 N"] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: "10 mm" } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] };
  const ran = await checkBuild(ir, { text: "in mm", settle: false });
  const buildId = saveBuild(db, { userId: "u_ada", brief: "in mm", answers: [], result: { ok: true, summary: "an arm", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  assert.equal((await ben("test-plan-from-design", { buildId })).error, "design_not_found", "someone else's design");
  const { protocol } = (await ada("test-plan-from-design", { buildId })).result;
  assert.equal((await ada("test-plan-from-design", { buildId })).result.existing, true);
  const loads = protocol.steps.filter((s) => s.measure);
  assert.deepEqual(loads.slice(0, 4).map((s) => s.measure.share), [0.25, 0.5, 0.75, 1]);
  const runId = ada("protocol-run", { id: protocol.id }).result.run.id;
  assert.equal((await ada("test-results-to-design", { runId })).error, "finish the run first");
  // tip deflection F·L³/(3·E·I): 100 · 0.5³ / (3 · 200e9 · 0.03·0.01³/12) = 8.33 mm at full load
  const reading = { 0.25: "2.1 mm", 0.5: "4.2 mm", 0.75: "lots", 1: "8.4 mm" };
  for (const s of protocol.steps) ada("protocol-run-step", { runId, reading: s.measure && /^Load/.test(s.text) ? reading[s.measure.share] : "" });
  const sent = (await ada("test-results-to-design", { runId })).result;
  assert.deepEqual(sent.findings.map((f) => f.agrees), [true, true, true]);
  assert.equal(sent.problems.length, 1, "a reading with no number is named, not dropped");
  assert.equal((await measurementsForBuild(db, { id: buildId, userId: "u_ada" })).history.length, 3);
  await ada("test-results-to-design", { runId });
  assert.equal((await measurementsForBuild(db, { id: buildId, userId: "u_ada" })).history.length, 3, "sending twice records once");
  assert.match(sent.entry.body, /That agrees/);
});

test("an agent asks the person before it signs or asks someone to witness", () => {
  for (const a of ["notebook-sign", "notebook-witness-request", "org-set-role"]) assert.ok(askFirst("lab", a), a);
  const id = page(); ada("notebook-sign", { id });
  assert.equal(ada("record-line", { action: "notebook-witness-request", input: { id, witness: "ben" } }).result.text, '"Titration", signed, asking ben');
});

test("a half design still tries every level of every factor equally", () => {
  const factors = ["A", "B", "C"].map((name) => ({ name, levels: ["low", "high"] }));
  const { runs } = ada("experimentDesign", { factors, type: "fractional" }).result;
  assert.equal(runs.length, 4);
  for (const f of ["A", "B", "C"]) assert.equal(runs.filter((r) => r[f] === "high").length, 2, `${f} is tried at both levels`);
});

test("a bottle named with its strength is looked up as the compound", async () => {
  const asked = [];
  const fetchJson = async (url) => { asked.push(decodeURIComponent(url)); const e = new Error("404"); e.status = 404; throw e; };
  const look = (name) => actions.get("safety-lookup")({ db, userId: "u_ada", fetchJson }, { data: {} }, { name });
  assert.equal((await look("Sodium hydroxide 0.100 M")).result.compound, "Sodium hydroxide");
  assert.equal((await look("Acetic acid (5%)")).result.compound, "Acetic acid");
  assert.equal((await look("2-propanol")).result.compound, "2-propanol");
  assert.match(asked[0], /name\/Sodium hydroxide\/cids/);
});
