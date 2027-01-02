// MCP Phase 1 independent-audit fix pins (D1–D5 + catalogue count).
// Every case here failed against the pre-fix tree: private/internal/local/
// user-scope DTUs leaked to anonymous and cross-tenant search, timeline and
// expert-mode results carried actor/creator/provider identity to anonymous
// callers, verify resolved private citations and could spend/mint for
// anonymous callers, lens.run accepted unbounded CPU inputs, and anonymous
// dispatch wrote billing log rows.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { privateDtuHiddenFrom } from "../lib/dtu-read-access.js";
import {
  discoverLensActions, isAllowlistedLensAction, shapeMcpResult, validateLensRunParams,
} from "../lib/mcp-public-tools.js";
import { listExposedTools, mcpCallGuard } from "../lib/mcp-server-host.js";
import { gatherSourcesForQuery } from "../lib/expert-mode.js";
import { verifyClaim } from "../lib/reason-verify.js";
import { verifyAttestation } from "../lib/receipts/attest.js";
import { billMacroCall } from "../lib/macro-billing.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function fixtureDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
    data TEXT, content TEXT, body_json TEXT, visibility TEXT, lens_id TEXT, created_at TEXT,
    minted_by_provider TEXT, minted_by_model TEXT)`);
  const ins = db.prepare("INSERT INTO dtus VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const rows = [
    ["d-priv-vis", "Zephyr private art", "userA", JSON.stringify({ human: { summary: "zephyr secret" } }), "private"],
    ["d-internal", "Zephyr internal note", "userA", JSON.stringify({ human: { summary: "zephyr internal" } }), "internal"],
    ["d-local", "Zephyr local draft", "userA", JSON.stringify({ scope: "local", human: { summary: "zephyr local" } }), null],
    ["d-user-scope", "Zephyr user scope", "userA", JSON.stringify({ scope: "user", privacy: "private", human: { summary: "zephyr user" } }), null],
    ["d-personal-spaced", "Zephyr spaced personal", "userA", '{"scope": "personal", "human":{"summary":"zephyr spaced"}}', null],
    ["d-personal", "Zephyr personal", "userA", JSON.stringify({ scope: "personal", human: { summary: "zephyr personal" } }), null],
    ["d-global-priv", "Zephyr global private", "userA", JSON.stringify({ scope: "global", visibility: "private", human: { summary: "zephyr gp" } }), "private"],
    ["d-quarantine", "Zephyr quarantined", "userA", JSON.stringify({ scope: "global", tags: ["quarantine:review"], human: { summary: "zephyr q" } }), "public"],
    ["d-public", "Zephyr public guide", "userA", JSON.stringify({ scope: "global", human: { summary: "zephyr public" } }), "public"],
  ];
  rows.forEach((r, i) => ins.run(r[0], "note", r[1], r[2], r[2], r[3], null, r[3], r[4], "math", `2026-01-0${i + 1}`, "ProvX", "ModelY"));
  return db;
}
const stateDtus = () => new Map([
  ["m-global-priv", { id: "m-global-priv", title: "Quasar global private", scope: "global", visibility: "private", privacy: "private", ownerId: "userA", human: { summary: "quasar secret" }, createdAt: "2026-02-01" }],
  ["m-global-internal", { id: "m-global-internal", title: "Quasar internal", scope: "global", visibility: "internal", ownerId: "userA", human: { summary: "quasar internal" }, createdAt: "2026-02-02" }],
  ["m-synced-priv", { id: "m-synced-priv", title: "Quasar synced private", scope: "synced_global", visibility: "private", ownerId: "userA", human: { summary: "quasar synced" }, createdAt: "2026-02-03" }],
  ["m-global-fedlocal", { id: "m-global-fedlocal", title: "Quasar fed local", scope: "global", federation_tier: "local", ownerId: "userA", human: { summary: "quasar fed" }, createdAt: "2026-02-04" }],
  ["m-quarantine", { id: "m-quarantine", title: "Quasar quarantined", scope: "global", tags: ["quarantine:review"], ownerId: "userA", human: { summary: "quasar q" }, createdAt: "2026-02-05" }],
  ["m-author-local", { id: "m-author-local", title: "Quasar author local", scope: "local", author: "userA", human: { summary: "quasar author" }, createdAt: "2026-02-06" }],
  ["m-mine-personal", { id: "m-mine-personal", title: "Quasar mine", scope: "personal", ownerId: "userA", human: { summary: "quasar mine" }, createdAt: "2026-02-07" }],
  ["m-global", { id: "m-global", title: "Quasar public", scope: "global", ownerId: "userA", human: { summary: "quasar public" }, createdAt: "2026-02-08" }],
]);
const ids = (r) => r.results.map((x) => x.id).sort();

describe("D1 search visibility", () => {
  it("SQL leg: anon and other-user see only the true public DTU", () => {
    const db = fixtureDb();
    assert.deepEqual(ids(searchDtus(db, "zephyr", { requesterId: null, limit: 50 })), ["d-public"]);
    assert.deepEqual(ids(searchDtus(db, "zephyr", { requesterId: "anon", limit: 50 })), ["d-public"]);
    assert.deepEqual(ids(searchDtus(db, "zephyr", { requesterId: "userB", limit: 50 })), ["d-public"]);
  });
  it("SQL leg: owner still finds every own DTU immediately", () => {
    const db = fixtureDb();
    const got = ids(searchDtus(db, "zephyr", { requesterId: "userA", limit: 50 }));
    for (const id of ["d-priv-vis", "d-internal", "d-local", "d-user-scope", "d-personal-spaced", "d-personal", "d-global-priv", "d-public"]) {
      assert.ok(got.includes(id), id);
    }
  });
  it("in-memory merge: global/synced scope never overrides private/internal/federation/quarantine", () => {
    const db = fixtureDb();
    assert.deepEqual(ids(searchDtus(db, "quasar", { requesterId: null, stateDtus: stateDtus(), limit: 50 })), ["m-global"]);
    assert.deepEqual(ids(searchDtus(db, "quasar", { requesterId: "userB", stateDtus: stateDtus(), limit: 50 })), ["m-global"]);
  });
  it("in-memory merge: author-form owned local resolves for its owner", () => {
    const db = fixtureDb();
    const got = ids(searchDtus(db, "quasar", { requesterId: "userA", stateDtus: stateDtus(), limit: 50 }));
    for (const id of ["m-author-local", "m-mine-personal", "m-global-priv", "m-global"]) assert.ok(got.includes(id), id);
  });
  it("predicate covers spaced/cased scope and visibility forms", () => {
    assert.equal(privateDtuHiddenFrom({ scope: " Personal ", ownerId: "userA" }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "local", author: "userA" }, "userB"), true);
    assert.equal(privateDtuHiddenFrom({ scope: "local", author: "userA" }, "userA"), false);
    assert.equal(privateDtuHiddenFrom({ visibility: " Internal ", ownerId: "userA" }, null), true);
    assert.equal(privateDtuHiddenFrom({ scope: "global", visibility: "public" }, null), false);
  });
  it("meta.hidden hides from anonymous and owner alike", () => {
    const d = { scope: "global", visibility: "public", ownerId: "userA",
      meta: { hidden: true } };
    assert.equal(privateDtuHiddenFrom(d, null), true);
    assert.equal(privateDtuHiddenFrom(d, "userA"), true);
    assert.equal(privateDtuHiddenFrom({ ...d, meta: { hidden: false } }, null), false);
  });
});

describe("D2 identity stripping", () => {
  it("catalogue is 24 tools; timeline/dtu.create/solver/ops require auth, 10 anonymous", () => {
    const tools = listExposedTools();
    assert.equal(tools.length, 24);
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const n of ["concord.event_timeline.recent", "concord.dtu.create",
      "concord.solver.list", "concord.solver.solve"]) {
      assert.equal(byName.get(n).requiresAuth, true, n);
    }
    assert.equal(tools.filter((t) => t.name.startsWith("concord.ops.")).length, 10);
    assert.ok(tools.filter((t) => t.name.startsWith("concord.ops."))
      .every((t) => t.requiresAuth));
    assert.equal(tools.filter((t) => !t.requiresAuth).length, 10);
    const cap = { tryConsume: () => true };
    assert.equal(mcpCallGuard(byName.get("concord.event_timeline.recent"), { ip: "203.0.113.9" }, cap).allow, false);
  });
  it("deterministic and operator tool results are not identity-shaped", () => {
    const r = { ok: true, recipes: [{ id: "unit_conversion" }],
      sample_ids: ["math:beam_deflection"] };
    for (const n of ["concord.recipes.list", "concord.recipes.run",
      "concord.solver.list", "concord.solver.solve", "concord.ops.status"]) {
      assert.deepEqual(shapeMcpResult(n, r, null), r, n);
    }
  });
  it("timeline shaping strips actor ids for non-admin, keeps them for admin", () => {
    const r = { ok: true, rows: [{ id: 1, actor_id: "userA", actor_kind: "user", payload_json: '{"text":"hi","userId":"userA"}', payload: { text: "hi", userId: "userA", nested: { actor_id: "userA" } } }] };
    for (const actor of [null, { userId: "userB" }, { userId: "userB", role: "member" }]) {
      const shaped = shapeMcpResult("concord.event_timeline.recent", r, actor);
      assert.equal(JSON.stringify(shaped).includes("userA"), false, JSON.stringify(actor));
      assert.equal(shaped.rows[0].payload.text, "hi");
    }
    const admin = shapeMcpResult("concord.event_timeline.recent", r, { userId: "root", role: "admin" });
    assert.equal(admin.rows[0].actor_id, "userA");
    assert.equal(r.rows[0].actor_id, "userA"); // no mutation
  });
  it("expert_mode success strips creator/provider/model for anonymous", () => {
    const r = { ok: true, answer: "a", provider: "P", model: "M", minted_by_provider: "P", minted_by_model: "M",
      sources: [{ id: "s1", title: "t", creatorId: "u-secret", creator_id: "u-secret", mintedByProvider: "Prov", mintedByModel: "Mod" }] };
    const shaped = shapeMcpResult("concord.expert_mode.answer", r, null);
    const text = JSON.stringify(shaped);
    for (const leak of ["u-secret", "Prov", "Mod", '"P"', '"M"']) assert.equal(text.includes(leak), false, leak);
    assert.equal(shaped.sources[0].id, "s1");
    const authed = shapeMcpResult("concord.expert_mode.answer", r, { userId: "userB" });
    assert.equal("creatorId" in authed.sources[0], false);
    const owner = shapeMcpResult("concord.expert_mode.answer", r, { userId: "u-secret" });
    assert.equal(owner.sources[0].creatorId, "u-secret");
  });
  it("gatherSourcesForQuery: scope global never overrides visibility private (anon)", () => {
    const db = fixtureDb();
    const anon = gatherSourcesForQuery(db, { query: "zephyr", userId: null, limit: 20 }).map((s) => s.id);
    assert.deepEqual(anon, ["d-public"]);
    const anonPlaceholder = gatherSourcesForQuery(db, { query: "zephyr", userId: "anon", limit: 20 }).map((s) => s.id);
    assert.deepEqual(anonPlaceholder, ["d-public"]);
    const owner = gatherSourcesForQuery(db, { query: "zephyr", userId: "userA", limit: 20 }).map((s) => s.id);
    assert.ok(owner.includes("d-global-priv") && owner.includes("d-public"));
  });
});

describe("D3 verify", () => {
  it("private/local/spaced-personal citations do not resolve anonymous", async () => {
    const db = fixtureDb();
    for (const id of ["d-priv-vis", "d-internal", "d-local", "d-user-scope", "d-personal", "d-personal-spaced", "d-global-priv", "d-quarantine"]) {
      const v = await verifyClaim(db, { claim: "zephyr claim", citationIds: [id], requesterId: "anon", useCouncil: false, useProof: false });
      assert.equal(v.citationsResolved, 0, id);
      assert.deepEqual(v.unresolvedIds, [id], id);
    }
    const pub = await verifyClaim(db, { claim: "zephyr claim", citationIds: ["d-public"], requesterId: "anon", useCouncil: false, useProof: false });
    assert.equal(pub.citationsResolved, 1);
    const owner = await verifyClaim(db, { claim: "zephyr claim", citationIds: ["d-personal-spaced"], requesterId: "userA", useCouncil: false, useProof: false });
    assert.equal(owner.citationsResolved, 1);
  });
  it("anonymous verify is deterministic-only: no proof brain spend, no proven_claim mint", async () => {
    const db = fixtureDb();
    let brainCalls = 0;
    const v = await verifyClaim(db, {
      claim: "for all integers n, n + 0 = n", citationIds: [], requesterId: "anon",
      useCouncil: true, useProof: true,
      proofBrainFn: async () => { brainCalls++; return { text: "(check-sat)" }; },
      proofZ3Runner: async () => ({ available: true, result: "unsat" }),
    });
    assert.equal(brainCalls, 0);
    assert.equal(v.mode, "deterministic");
    assert.equal(v.proof, null);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM dtus").get().c, 9);
  });
});

describe("D4 lens.run bounds", () => {
  it("rejects oversize expression (2000 cap parity), factorize and combinations inputs", () => {
    assert.equal(validateLensRunParams("math", "symbolicCompute", { expression: "x".repeat(2001) }).ok, false);
    assert.equal(validateLensRunParams("math", "symbolicCompute", { expression: "x^2+1", operation: "simplify" }).ok, true);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "factorize", n: 999999999999989 }).ok, false);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "factorize", n: 360 }).ok, true);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "combinations", n: 100000000, k: 50000000 }).ok, false);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "combinations", n: 10, k: 3 }).ok, true);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "permutations", n: 100000000, k: 50000000 }).ok, false);
    assert.equal(validateLensRunParams("math", "numberTheory", { tool: "divisors", n: 999999999999989 }).ok, false);
    assert.equal(validateLensRunParams("math", "polynomialRootsGeneral", { coefficients: Array(500).fill(1) }).ok, false);
    assert.equal(validateLensRunParams("math", "polynomialRootsGeneral", { coefficients: [1, -3, 2] }).ok, true);
  });
  it("legit deterministic actions across the allowlist pass; junk is refused clearly", () => {
    for (const [d, a, p] of [
      ["math", "unitConvert", { value: 1, from: "m", to: "ft" }],
      ["physics", "kinematics-1d", { v0: 0, a: 9.8, t: 2 }],
      ["physics", "projectile", { v0: 20, angleDeg: 45 }],
      ["physics", "constants", {}],
      ["physics", "convert-units", { value: 1, from: "km", to: "m", kind: "length" }],
      ["astronomy", "lightTravelTime", { distanceLightYears: 4.24 }],
      ["astronomy", "celestialPosition", { body: "Mars", latitude: 40.7, longitude: -74 }],
    ]) assert.equal(validateLensRunParams(d, a, p).ok, true, `${d}.${a}`);
    const bad = validateLensRunParams("math", "symbolicCompute", { expression: 42 });
    assert.equal(bad.ok, false);
    assert.ok(typeof bad.error === "string" && bad.error.length > 0);
    assert.equal(validateLensRunParams("math", "unitConvert", { value: "x".repeat(5000), from: "m", to: "ft" }).ok, false);
    assert.equal(validateLensRunParams("astronomy", "celestialPosition", { body: "Mars", latitude: 9999 }).ok, false);
  });
});

describe("D5 low-severity honesty", () => {
  it("lens.discover proto-shaped domains are refused, never throw or leak internals", () => {
    for (const d of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      const r = discoverLensActions(d);
      assert.equal(r.ok, false, d);
      assert.equal(r.error, "domain_not_allowlisted", d);
      assert.equal(isAllowlistedLensAction(d, "polluted"), false, d);
    }
    assert.equal(discoverLensActions("math").ok, true);
  });
  it("receipt.verify never echoes an attacker-supplied signature reason", () => {
    const r = verifyAttestation({ x: 1, signature: { signature: null, reason: "INJECTED-REASON" } });
    assert.equal(r.valid, false);
    assert.equal(JSON.stringify(r).includes("INJECTED-REASON"), false);
    assert.equal(r.reason, "unsigned");
  });
  it("anonymous billing dispatch writes no log row; authed still records", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE macro_call_log (id INTEGER PRIMARY KEY, user_id TEXT, api_key_id TEXT,
      domain TEXT, macro_name TEXT, duration_ms INTEGER, status TEXT, cost_units REAL, cascade_payment_id TEXT, ref_id TEXT UNIQUE, ts INTEGER)`);
    const count = () => db.prepare("SELECT COUNT(*) c FROM macro_call_log").get().c;
    billMacroCall(db, { userId: null, apiKeyId: null, domain: "recipes", name: "run", durationMs: 1, status: "ok", refId: null });
    billMacroCall(db, { userId: "anon", apiKeyId: null, domain: "math", name: "symbolicCompute", durationMs: 1, status: "ok", refId: null });
    assert.equal(count(), 0);
    billMacroCall(db, { userId: "userA", apiKeyId: null, domain: "recipes", name: "run", durationMs: 1, status: "ok", refId: null });
    assert.equal(count(), 1);
  });
  it("docs state the 24-tool catalogue with timeline auth-gated", () => {
    const doc = fs.readFileSync(path.join(here, "../../docs/MCP_SERVER.md"), "utf8");
    assert.ok(/24 tools/.test(doc), "count stated");
    assert.ok(/concord\.event_timeline\.recent[^\n]*\*\*yes\*\*/.test(doc), "timeline auth in table");
  });
});
