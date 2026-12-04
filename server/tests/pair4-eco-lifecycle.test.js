// Pair 4 — eco pin: the climate-action log's lifecycle and the species
// fallback's honest confidence.
import test from "node:test";
import assert from "node:assert/strict";
import registerEcoActions from "../domains/eco.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

function setup() {
  const actions = new Map();
  registerEcoActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  globalThis._concordSTATE = {};
  return actions;
}
const ctxFor = (userId) => ({ actor: { userId }, userId });
const call = (actions, name, ctx, params) => actions.get(`eco.${name}`)(ctx, { data: {} }, params);

test("climate-actions: log, list, unlog — and unlog is owner-scoped", async () => {
  const actions = setup();
  const u1 = ctxFor("u1");
  const made = await call(actions, "climate-actions-log", u1, { slug: "bike-commute-week" });
  assert.equal(made.ok, true);
  const entryId = made.result.entry.id;
  await call(actions, "climate-actions-log", u1, { slug: "bike-commute-week" });
  let logged = await call(actions, "climate-actions-logged", u1, {});
  assert.equal(logged.result.entries.length, 2);
  const stranger = await call(actions, "climate-actions-unlog", ctxFor("u2"), { entryId });
  assert.equal(stranger.ok, false);
  const removed = await call(actions, "climate-actions-unlog", u1, { entryId });
  assert.equal(removed.ok, true);
  assert.equal(removed.result.removed.id, entryId);
  logged = await call(actions, "climate-actions-logged", u1, {});
  assert.equal(logged.result.entries.length, 1);
});

test("species-suggest search fallback: accepted names first, confidence null not 0", async () => {
  const actions = setup();
  __setPublicFetchTestTransport(async (url) => {
    const payload = url.includes("/species/match")
      ? { usageKey: null, matchType: "NONE", alternatives: [] }
      : { results: [
          { key: 11, canonicalName: "Quercus alba f. latiloba", scientificName: "Quercus alba f. latiloba (Sarg.) E.J.Palmer", taxonomicStatus: "SYNONYM", rank: "SPECIES", kingdom: "Plantae" },
          { key: 22, canonicalName: "Quercus alba", scientificName: "Quercus alba L.", taxonomicStatus: "ACCEPTED", rank: "SPECIES", kingdom: "Plantae" },
        ] };
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  });
  try {
    const out = await call(actions, "species-suggest", ctxFor("u1"), { name: "quercus alba" });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.result.primary, null);
    assert.equal(out.result.alternatives.length, 2);
    assert.equal(out.result.alternatives[0].status, "ACCEPTED");
    assert.equal(out.result.alternatives[0].confidence, null);
    assert.equal(out.result.alternatives[1].status, "SYNONYM");
  } finally {
    __setPublicFetchTestTransport(null);
  }
});
