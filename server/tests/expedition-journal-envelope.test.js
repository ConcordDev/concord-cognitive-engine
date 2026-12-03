// Expedition-Journal — the world key must survive every dispatch envelope.
//
// Review 2's batch-cycle re-walk (2026-12-02, third sitting) failed both
// core writes live with "unknown world:" and every non-Hub stage list with
// "Could not load this world's stages.", while the Hub list loaded. The
// domain's registration shim extracted params from exactly ONE envelope
// shape ({ artifact: { data } } as the sole key); under any other shape the
// handlers received no worldId — writes fail closed on the empty key and
// the one read with a server default (progress) silently served the Hub,
// which the page's own worldId guard then rejected for every other world.
//
// This suite drives the domain through its own register export under the
// envelope shapes the fleet's dispatchers have historically produced and
// pins that the selected world resolves in each of them. The canonical
// flat shape and the sole-key artifact shape are controls (they passed
// before the fix); the sibling-key and nested shapes are the discriminators.

import test from "node:test";
import assert from "node:assert/strict";

import registerExpeditionJournalActions from "../domains/expedition-journal.js";

function harness() {
  globalThis._concordSTATE = {};
  const handlers = new Map();
  registerExpeditionJournalActions((d, a, h) => handlers.set(`${d}.${a}`, h));
  const ctx = { actor: { userId: "envelope-tester" } };
  const call = (name, input = {}) => handlers.get(`expedition-journal.${name}`)(ctx, input);
  return { call };
}

const ENVELOPES = {
  "flat (canonical)": (p) => ({ ...p }),
  "sole-key artifact": (p) => ({ artifact: { data: { ...p } } }),
  "artifact with siblings": (p) => ({ artifact: { data: { ...p } }, input: { ...p } }),
  "nested input": (p) => ({ input: { ...p } }),
  "nested data": (p) => ({ data: { ...p } }),
};

for (const [label, wrap] of Object.entries(ENVELOPES)) {
  test(`progress resolves the selected world through the ${label} envelope`, async () => {
    const { call } = harness();
    const r = await call("progress", wrap({ worldId: "cyber" }));
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
    assert.equal(r.result.worldId, "cyber");
    assert.equal(r.result.stages[0].title, "Jack in");
  });

  test(`mark-stage persists through the ${label} envelope`, async () => {
    const { call } = harness();
    const r = await call("mark-stage", wrap({ worldId: "fantasy", stageId: "arrive", done: true }));
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
    assert.equal(r.result.world.worldId, "fantasy");
    assert.equal(r.result.world.completed, 1);
    assert.equal(r.result.totalXp, 25);
  });

  test(`entry-add persists against the selected world through the ${label} envelope`, async () => {
    const { call } = harness();
    const r = await call("entry-add", wrap({ worldId: "lattice-crucible", stageId: "arrive", text: "Envelope probe entry." }));
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
    assert.equal(r.result.entry.worldId, "lattice-crucible");
    const list = await call("entry-list", { worldId: "lattice-crucible" });
    assert.equal(list.result.count, 1);
  });
}

test("a genuinely keyless write still fails closed with the honest error", async () => {
  const { call } = harness();
  const r = await call("mark-stage", { stageId: "arrive", done: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /^unknown world: /);
});

test("an unknown world still fails closed under a wrapped envelope", async () => {
  const { call } = harness();
  const r = await call("entry-add", { input: { worldId: "atlantis", text: "x" } });
  assert.equal(r.ok, false);
  assert.match(r.error, /^unknown world: atlantis/);
});
