// Results sent to outside agents must stay correct as well as private: an
// answer whose formula, unit, date or verdict was blanked is a wrong answer.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shapeMcpResult, stripIdentityFields, isIdentityFieldKey } from "../lib/mcp-public-tools.js";

const VIEWERS = [null, { userId: "someone-else" }];

describe("computed answers arrive exactly as computed", () => {
  const cases = [
    ["concord.math", { ok: true, result: { input: "x^2+2*x", display: "d/dx [ x^2+2*x ] = 2 * x + 2" } }],
    ["concord.lens.run", { ok: true, result: { value: 5, from: "km", to: "mi", units: { v: "m/s", a: "m/s²" }, equations: ["v = v₀ + at"] } }],
    ["concord.lens.run", { ok: false, error: 'Dimension mismatch: "km" is length, "kg" is mass.' }],
    ["concord.lens.run", { ok: true, result: { when: "2026-12-30T10:00:00.000Z", dec: "0°", observerLocation: { lat: 40, lon: -105 } } }],
    ["concord.receipt.verify", { ok: true, valid: true, keyId: "k1", schema: "concord-calc-receipt/4" }],
    ["concord.receipt.verify", { ok: false, valid: false, reason: "bad_signature" }],
    ["concord.cross_world_effectiveness.explain", { ok: true, worldId: "tunya", multiplier: 0.8, note: "tunya supports fire." }],
  ];
  for (const [tool, result] of cases) {
    it(`${tool}: ${JSON.stringify(result).slice(0, 60)}`, () => {
      for (const v of VIEWERS) assert.deepEqual(shapeMcpResult(tool, structuredClone(result), v), result);
    });
  }
});

describe("readable records keep their title, id and date", () => {
  const titles = ["Steel beam bending", "Area of a circle: A = pi*r^2", "Group theory intro", "Host cell proteins",
    "Client server model", "World war two causes", "Contact lenses care", "How bread rises", "Room temperature superconductors"];
  for (const title of titles) {
    it(title, () => {
      const row = { id: "dtu_9f3a1c7e2b10aa01", title, created_at: "2026-12-30T10:00:00Z" };
      for (const v of VIEWERS) {
        const out = shapeMcpResult("concord.dtu.search", { ok: true, count: 1, results: [{ ...row, creator_id: "u_8812" }] }, v);
        assert.deepEqual(out, { ok: true, count: 1, results: [row] });
        const ans = shapeMcpResult("concord.expert_mode.answer", { ok: true, answer: `${title} [1]`, sources: [{ ...row, creator_id: "u_8812" }] }, v);
        assert.deepEqual(ans, { ok: true, answer: `${title} [1]`, sources: [row] });
      }
    });
  }
  it("a verified claim keeps the claim, the missing ids and the proof", () => {
    const r = { ok: true, claim: "F = m*a at 5 m/s", unresolvedIds: ["dtu_1735660000000_x8k2p1"], verdict: "refuted",
      council: "SUPPORTED: the source states the same law.", proof: { verdict: "refuted", formalisation: "(assert (= x 1))", counterexample: "x = 2", creator_id: "u_8812" } };
    const out = shapeMcpResult("concord.verify", r, null);
    assert.equal("creator_id" in out.proof, false);
    const { creator_id: _c, ...proof } = r.proof;
    assert.deepEqual(out, { ...r, proof });
  });
});

describe("personal details are still hidden", () => {
  const bad = [
    ["jane.doe@example.com", "Write to jane.doe@example.com for the file"],
    ["555-201-3344", "Call 555-201-3344 for the file, user: jane"],
    ["u_8812", "Posted by u_8812 last week"],
    ["victim123", "actor_id: victim123"], ["victim123", "@victim123 said hi"],
    ["victim123", "username victim123"], ["victim123", "user-victim123"], ["victim123", "аctor_id: victim123"],
    ["Jane Doe", "name: Jane Doe"], ["victim123", '{"creatorId":"victim123"}'],
  ];
  for (const [secret, text] of bad) {
    it(text, () => {
      for (const [tool, r] of [
        ["concord.dtu.search", { ok: true, results: [{ id: "d1", title: text, snippet: text }] }],
        ["concord.expert_mode.answer", { ok: true, answer: text, sources: [{ id: "d1", title: text, snippet: text }] }],
        ["concord.verify", { ok: true, council: text }],
        ["concord.event_timeline.recent", { ok: true, rows: [{ id: 1, payload: { text } }] }],
      ]) assert.equal(JSON.stringify(shapeMcpResult(tool, r, null)).includes(secret), false, tool);
    });
  }
  it("a record's own creator is hidden wherever the id repeats it", () => {
    const out = shapeMcpResult("concord.dtu.search", { ok: true, results: [
      { id: "dtu_victim77_note", title: "Notes from victim77", creator_id: "victim77" }] }, null);
    assert.equal(JSON.stringify(out).includes("victim77"), false, JSON.stringify(out));
  });
  it("a reason is kept only when it is a plain code", () => {
    for (const reason of ["user:victim123", "victim123", "Jane Doe", "jane@example.com"]) {
      assert.equal("reason" in shapeMcpResult("concord.verify", { ok: false, reason }, null), false, reason);
    }
    assert.equal(shapeMcpResult("concord.event_timeline.recent", { ok: false, reason: "auth_required" }, null).reason, "auth_required");
  });
  it("both halves of a position are hidden, and a time is not", () => {
    assert.equal(isIdentityFieldKey("lon"), true);
    for (const k of ["colon", "along", "long_name"]) assert.equal(isIdentityFieldKey(k), false, k);
    assert.deepEqual(stripIdentityFields({ lat: 39.5, lon: -119.9, time: "2026-12-30T10:00:00Z" }), { time: "2026-12-30T10:00:00Z" });
    assert.notEqual(stripIdentityFields({ t: "2026-12-30T10:00:00Z user:victim123" }).t, "2026-12-30T10:00:00Z user:victim123");
  });
  it("does not change the result it was given", () => {
    const r = { ok: true, results: [{ id: "d1", title: "Beam", creator_id: "u_1" }] };
    const copy = structuredClone(r);
    shapeMcpResult("concord.dtu.search", r, null);
    assert.deepEqual(r, copy);
  });
});
