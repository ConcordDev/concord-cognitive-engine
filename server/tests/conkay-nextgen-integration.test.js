// Next-gen blockers integration: domain actions end-to-end on in-memory db
// (migrations 470+541). Chain persist/share/compose-by-id, sourced-input gate,
// branch/pin/sign-off/room/telemetry, turn ledger, research honesty, agent tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up470 } from "../migrations/470_conkay_designs.js";
import { up as up541 } from "../migrations/541_conkay_nextgen_blockers.js";
import register from "../domains/conkay-design.js";

function harness() {
  const db = new Database(":memory:");
  up470(db); up541(db);
  const actions = {};
  register((domain, name, fn) => { actions[name] = fn; });
  const run = (name, userId, params) => actions[name]({ db, actor: { userId } }, null, params);
  const TS = "2026-12-20T00:00:00.000Z";
  db.prepare("INSERT INTO conkay_designs (id, owner_id, name, ir_json, created_at, updated_at) VALUES (?,?,?,?,?,?)")
    .run("dsg_1", "alice", "Bracket", JSON.stringify({ design: { id: "dsg_1", name: "Bracket" }, nodes: [{ id: "plate", kind: "Plate", material: "steel-a36", geometry: { shape: "plate", length: "200 mm", width: "100 mm", thickness: "6 mm" } }], edges: [] }), TS, TS);
  return { db, run };
}
const chain = [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm", holes: 0, holeDiameter: "10 mm" } },
  { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
];

test("chain persist -> share viewer -> compose by id; stranger refused", async () => {
  const { run } = harness();
  const saved = await run("chain.save", "alice", { name: "bracket", steps: chain, designId: "dsg_1" });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const chainId = saved.result.chain.chainId;
  assert.equal((await run("chain.load", "bob", { chainId })).ok, false);
  assert.equal((await run("chain.share", "alice", { chainId, userId: "bob", role: "viewer" })).ok, true);
  const composed = await run("compose", "bob", { chainId });
  assert.equal(composed.ok, true, JSON.stringify(composed));
  assert.equal(composed.result.verdict, "PASS");
  assert.equal((await run("chain.update", "bob", { chainId, steps: chain })).ok, false); // viewer cannot edit
  const list = await run("chain.list", "bob", {});
  assert.equal(list.result.chains.length, 1);
  assert.equal(list.result.chains[0].role, "viewer");
});

test("sourced input gate: claim with locator/tier/hash enters, unsourced refused", async () => {
  const { db, run } = harness();
  const sha = "a".repeat(64);
  const ins = db.prepare("INSERT INTO conkay_research_claims (id,user_id,subject,property,value,unit,locator,tier,evidence_sha,status,detail_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  ins.run("clm_ok", "alice", "steel", "yield", 250, "MPa", "https://example.test/p1", "A", sha, "sourced", "{}", "2026-12-20T00:00:00Z");
  ins.run("clm_bad", "alice", "steel", "yield", 999, "MPa", null, null, null, "unverified_single_source", "{}", "2026-12-20T00:00:00Z");
  const steps = (id) => [{ id: "vm", check: "structural.von-mises", inputs: { stress: [[100e6,0,0],[0,0,0],[0,0,0]], yield: { sourcedClaimId: id } } }];
  const bad = await run("compose", "alice", { steps: steps("clm_bad") });
  assert.equal(bad.ok, false, JSON.stringify(bad));
  assert.match(bad.message, /locator|tier|evidence|status/);
  const good = await run("compose", "alice", { steps: steps("clm_ok") });
  assert.equal(good.ok, true, JSON.stringify(good));
});

test("design share/room/pin/signoff/telemetry/branch through actions", async () => {
  const { run } = harness();
  assert.equal((await run("design.share", "alice", { designId: "dsg_1", userId: "bob", role: "viewer" })).ok, true);
  const room = await run("room", "bob", { designId: "dsg_1" });
  assert.equal(room.ok, true, JSON.stringify(room));
  assert.equal(room.result.room.members.length, 2);
  const pin = await run("pin.add", "bob", { designId: "dsg_1", body: "check hole edge distance", nodeId: "plate" });
  assert.equal(pin.ok, true, JSON.stringify(pin));
  const sign = await run("signoff.add", "bob", { designId: "dsg_1", note: "reviewed rev 0" });
  assert.equal(sign.ok, true, JSON.stringify(sign));
  const signs = await run("signoff.list", "alice", { designId: "dsg_1" });
  assert.equal(signs.result.signoffs[0].status, "valid");
  const fork = await run("branch.fork", "bob", { designId: "dsg_1", name: "bob alt" });
  assert.equal(fork.ok, true, JSON.stringify(fork));
  const tel = await run("telemetry.ingest", "alice", { designId: "dsg_1", points: [
    { sensorId: "strain-1", ts: 1000, value: 100, unit: "µε" },
    { sensorId: "strain-1", ts: 2000, value: 110, unit: "µε" },
  ] });
  assert.equal(tel.ok, true, JSON.stringify(tel));
  const drift = await run("telemetry.drift", "bob", { designId: "dsg_1", sensorId: "strain-1" });
  assert.equal(drift.result.drift.delta, 10);
  const listed = await run("list", "bob", {});
  assert.ok(listed.result.designs.some((d) => d.id === "dsg_1" && d.role === "viewer"));
});

test("turn ledger + research honesty + agent tool through actions", async () => {
  const { run } = harness();
  const turn = await run("turn.record", "alice", { designId: "dsg_1", prompt: "make it lighter", brain: "conkay", model: "test", toolCalls: [{ name: "compose" }], plugTrace: ["cost.mass <- plate.mass"], receiptIds: ["r1"] });
  assert.equal(turn.ok, true, JSON.stringify(turn));
  assert.ok(!JSON.stringify(turn).includes("make it lighter"));
  const verify = await run("turn.verify", "alice", { turnId: turn.result.id });
  assert.equal(verify.result.verification.valid, true);
  const research = await run("research.value", "alice", { subject: "steel-a36", property: "yield_strength", unit: "MPa" });
  assert.equal(research.ok, true);
  assert.equal(research.result.gate.ok, false); // no seams wired -> honest refusal, no fabricated number
  const agent = await run("agent.solver", "alice", { mode: "catalogue" });
  assert.equal(agent.ok, true, JSON.stringify(agent).slice(0, 400));
  assert.equal(agent.result.result.counts.total, 173);
  assert.equal(agent.result.result.counts.plannerTaught, 138);
  assert.equal(agent.result.result.counts.direct, 33);
  assert.equal(agent.result.result.counts.graph, 2,
    "engineering.calc-sheet + engineering.tolerance-stack (props.calcSheet / props.toleranceStack) are graph-only");
  assert.ok(agent.result.receipt);
});
