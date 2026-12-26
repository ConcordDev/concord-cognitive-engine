// Concordia integration Phase 2 pin: every Phase-2 wire system (B8
// hub/world + B9 economy/housing/lens portals) is reachable through the
// real consumer dispatch (flag-off refuses, flag-on executes real module
// behaviour on TEST input derived from the per-ticket pins / real hub
// content), money/licence/housing-null/identity-spoof refusals are
// pinned, hub+economy+housing/lens run through the real gateway
// websocket concordia:system path, and the C# Phase-2 composition
// covers all 31 inventory classes with behaviour-invoking probes plus
// the vendor/storefront panel route wiring (structural; EditMode/
// runner/editor proof is proof-blocked, not claimed here).
// TEST data only: in-memory db, TEST users/listings; no live balances.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Database, serverDep } from "./test-deps.mjs";
import {
  concordiaSystemCatalog, dispatchConcordiaSystem,
} from "../../server/lib/concordia-integration-index.js";
import { mountGodotGateway } from "../../server/lib/godot-gateway.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura");

// TEST db, CI-02/CI-15 pin shapes (users/sparks_ledger/world_market/
// player_inventory). concordia_credits 777 must never move.
function testDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER,
      concordia_credits INTEGER);
    CREATE TABLE sparks_ledger (id TEXT, user_id TEXT, delta INTEGER,
      reason TEXT, world_id TEXT);
    CREATE TABLE world_market (world_id TEXT, resource_id TEXT,
      base_price INTEGER, supply_count INTEGER, demand_count INTEGER);
    CREATE TABLE player_inventory (id TEXT, user_id TEXT, item_type TEXT,
      item_id TEXT, item_name TEXT, quantity INTEGER, quality INTEGER);
    INSERT INTO users VALUES ('TEST-u', 1000, 777);
    INSERT INTO users VALUES ('TEST-gateway', 1000, 777);
    INSERT INTO world_market VALUES ('TEST-world','iron',10,200,10);`);
  return db;
}
const ccOf = (db, id = "TEST-u") => db.prepare(
  "SELECT concordia_credits c FROM users WHERE id = ?").get(id).c;
const sparksOf = (db, id = "TEST-u") => db.prepare(
  "SELECT sparks s FROM users WHERE id = ?").get(id).s;

const gear = { id: "TEST-sword", current_durability: 20,
  max_durability: 100, item_level: 5 };
const book = { id: "book-1", ownerId: "TEST-spellbook-dtu",
  meta: { license_class: "tradeable" },
  data: { spells: [{ id: "dtu_lattice_arc_v1", resource_bar: "mana",
    bar_cost: 18, range_m: 14 }] } };

// id -> { flag (verified vs hello/header/ConcordiaFlags), user?, steps }
const CASES = {
  "emotes": { flag: "cf.anim.emotes", steps: [
    ["perform", { emote: "wave", nowMs: 0 }],
    ["deliver", { recipientIds: ["a", "b"],
      safety: { b: { blocked: ["TEST-emotes"] } } }]] },
  "hub-towns": { flag: "cf.hub.towns", steps: [["derive", {}]] },
  "hub-zones": { flag: "cf.hub.zones", steps: [
    ["registry", {}], ["combat", { x: 60, z: 40 }],
    ["district", { x: 104, z: -56 }]] },
  "industrial-districts": { flag: "cf.hub.industrialDistricts", steps: [
    ["anchors", {}]] },
  "market-plaza-anchors": { flag: "cf.hub.marketPlaza", steps: [
    ["anchors", {}],
    ["assign", { anchorId: "anchor:service-market",
      occupantId: "merchant_01", kind: "stall" }],
    ["capacity", {}], ["release", { anchorId: "anchor:service-market" }]] },
  "travel-book": { flag: "cf.hub.travelBook", steps: [
    ["discover", { worldId: "tunya", nowMs: 1000 }], ["book", {}],
    ["isDiscovered", { worldId: "tunya" }]] },
  "world-map": { flag: "cf.hub.worldMap", steps: [
    ["bounds", {}], ["project", { x: 0, z: 0 }],
    ["markers", { discoveredGates: [{ worldId: "tunya" }],
      gatePositions: { tunya: { x: 10, z: 20 } },
      questMarkers: [{ id: "q1", position: { x: 1, z: 2 } }] }],
    ["minimap", { player: { x: 0, z: 0 }, target: { x: 30, z: 40 },
      radiusM: 10 }]] },
  "caravan-trade-hud": { flag: "cf.hud.caravanTrade", steps: [
    ["hud", { fromId: "concordia-hub:plaza", toId: "concordia-hub:market",
      progress: 0.5,
      cargo: [{ itemId: "iron", quantity: 3, priceSparks: 10 }] }],
    ["summary", { cargo: [{ itemId: "iron", quantity: 3, priceSparks: 10 },
      { itemId: "mystery", quantity: 1 }] }]] },
  "dtu-world-objects": { flag: "cf.economy.dtuWorldObjects", steps: [
    ["describe", { dtu: { id: "dtu-1", title: "Chair",
        meta: { license_class: "tradeable", kind: "furniture" } },
      anchorId: "anchor:stall-1", anchorIds: ["anchor:stall-1"] }],
    ["describeMany", { dtus: [{ id: "dtu-1",
      meta: { license_class: "tradeable" } }] }]] },
  "dual-wallet-hud": { flag: "cf.economy.dualWalletHud", steps: [
    ["derive", { sparks: 100, concordCoinRecord: 50 }],
    ["spendDecision", { currency: "sparks", amount: 40, sparks: 100 }]] },
  "evo-asset-provenance": { flag: "cf.economy.evoAssetProvenance", steps: [
    ["record", { event: { kind: "craft", itemId: "sword-1",
      recipeId: "recipe-iron-sword", meta: { license_class: "tradeable" } } }],
    ["records", { events: [{ kind: "loot", itemId: "fang-1",
      speciesId: "wolf", meta: { license_class: "tradeable" } }] }]] },
  "housing": { flag: "cf.economy.housing", steps: [
    ["descriptor", { house: { id: "ph_1", user_id: "TEST-housing",
      world_id: "concordia-hub", name: "TEST House",
      visibility: "friends", district_id: "concordia-hub:plaza" } }],
    ["access", { house: { id: "ph_1", user_id: "TEST-housing",
      visibility: "private", district_id: "concordia-hub:plaza" } }],
    ["summary", { houses: [{ id: "ph_1", user_id: "TEST-housing",
      visibility: "public", district_id: "concordia-hub:plaza" }] }]] },
  "lens-districts": { flag: "cf.economy.lensDistricts", steps: [
    ["registry", {}],
    ["transition", { lensId: "studio", skillLevel: 0 }]] },
  "progression-presentation": { flag: "cf.play.progressionPresentation",
    steps: [["events", {
      before: [{ skillId: "blade", totalExp: 0, source: "server" }],
      after: [{ skillId: "blade", totalExp: 1000, source: "server" }] }]] },
  "reputation-effects": { flag: "cf.standing.effects", steps: [
    ["effects", { tier: "honored" }],
    ["price", { priceSparks: 100, tier: "honored" }],
    ["gate", { tier: "honored", requiredTier: "neutral" }]] },
  "services-sparks": { flag: "cf.economy.servicesSparks", user: "TEST-u",
    steps: [
      ["quote", { item: gear }],
      ["repair", { item: gear }],
      ["classify", { origin: "quest_reward" }],
      ["award", { origin: "quest_reward", amount: 10 }]] },
  "skill-sheet": { flag: "cf.play.skillSheet", steps: [
    ["sheet", { skillRows: [{ id: "blade", name: "Blade" }],
      expBySkill: { blade: 1000 },
      combatEvents: [{ kind: "combat:hit", payload: { eventId: "e1",
        attackerId: "TEST-skill-sheet", victimId: "npc", damage: 12,
        skillId: "blade" } }] }]] },
  "spellbook-dtu": { flag: "cf.economy.spellbookDtu", steps: [
    ["publish", { dtu: book }],
    ["sell", { dtu: book, price: 0 }],
    ["use", { dtu: book, spellId: "dtu_lattice_arc_v1" }]] },
  "standing-panel": { flag: "cf.standing.panel", steps: [
    ["panel", {}], ["country", { countryId: "TEST-no-such-country" }]] },
  "ui-sounds": { flag: "cf.audio.uiSounds", steps: [
    ["resolve", { eventKind: "ui:click" }], ["inventory", {}]] },
  "world-market-screen": { flag: "cf.economy.worldMarketScreen", steps: [
    ["screen", { sparksBalance: 100 }], ["summary", { sparksBalance: 100 }]] },
  "world-market-sparks": { flag: "cf.economy.worldMarketSparks",
    user: "TEST-u", steps: [
      ["list", {}], ["quote", { resourceId: "iron", quantity: 2 }],
      ["buy", { resourceId: "iron", quantity: 1 }],
      ["sell", { resourceId: "iron", quantity: 1 }]] },
};

test("catalog: exactly 22 Phase-2 systems with verified flags (Phase 1 still 37)", () => {
  const catalog = concordiaSystemCatalog();
  const phase2 = catalog.filter((s) => s.phase === 2);
  assert.equal(phase2.length, 22);
  assert.deepEqual(phase2.map((s) => s.id).sort(), Object.keys(CASES).sort());
  assert.equal(catalog.filter((s) => s.phase === 1).length, 37);
  for (const s of phase2) {
    assert.equal(s.flag, CASES[s.id].flag, `${s.id} flag`);
    assert.ok(s.ticket, s.id);
    assert.ok(s.actions.length >= 1, s.id);
  }
  // Library rows never registered.
  for (const id of ["heap-download-budget", "renderer-reduction",
    "threads-spike", "webgpu-spike"])
    assert.ok(!catalog.some((s) => s.id === id), id);
});

test("every Phase-2 system flag-off dispatch refuses flag_off", async () => {
  for (const s of concordiaSystemCatalog().filter((x) => x.phase === 2)) {
    const res = await dispatchConcordiaSystem({
      userId: "TEST-flag-off", worldId: "TEST-world",
      system: s.id, action: s.actions[0], input: {}, flags: {} });
    assert.equal(res.ok, false, s.id);
    assert.equal(res.reason, "flag_off", s.id);
    assert.equal(res.flag, s.flag, s.id);
  }
});

test("every Phase-2 system flag-on representative operation executes real behaviour", async () => {
  const db = testDb();
  try {
    for (const [id, c] of Object.entries(CASES)) {
      let last = null;
      for (const [action, input] of c.steps) {
        last = await dispatchConcordiaSystem({
          db, userId: c.user ?? `TEST-${id}`, worldId: "TEST-world",
          system: id, action, input, flags: { [c.flag]: true } });
        assert.notEqual(last.reason, "unknown_system", `${id}.${action}`);
        assert.notEqual(last.reason, "unknown_action", `${id}.${action}`);
        assert.notEqual(last.reason, "flag_off", `${id}.${action}`);
        assert.notEqual(last.reason, "system_failed",
          `${id}.${action}: ${last.error ?? ""}`);
        assert.equal(last.ok, true,
          `${id}.${action} expected ok, got ${JSON.stringify(last)}`);
      }
      assert.ok(last, id);
    }
    // Sparks settled on TEST rows only; CC column never moved.
    assert.equal(ccOf(db), 777);
  } finally { db.close(); }
});

test("money/licence/housing-null/identity-spoof refusals pinned", async () => {
  const db = testDb();
  const d = (system, action, input = {}, userId = "TEST-u", useDb = db) =>
    dispatchConcordiaSystem({ db: useDb, userId, worldId: "TEST-world",
      system, action, input, flags: { [CASES[system].flag]: true } });
  try {
    // CC refused everywhere, ccMoved 0, legacy CC balance untouched.
    for (const currency of ["cc", "concord_coin", "concordia_credits"]) {
      const r = await d("world-market-sparks", "buy",
        { resourceId: "iron", currency });
      assert.equal(r.ok, false, currency); assert.equal(r.ccMoved, 0);
    }
    assert.equal((await d("dual-wallet-hud", "spendDecision",
      { currency: "concord_coin", amount: 5, sparks: 100,
        concordCoinRecord: 999 })).reason, "cc-never-spendable-in-world");
    assert.equal((await d("reputation-effects", "price",
      { priceSparks: 100, tier: "honored", currency: "concord_coin" }))
      .reason, "cc-price-refused-sparks-only");
    const caravan = await d("caravan-trade-hud", "summary", { cargo: [
      { itemId: "gem", quantity: 1, priceSparks: 5,
        currency: "concord_coin" }] });
    assert.equal(caravan.refused.length, 1); assert.equal(caravan.ccMoved, 0);
    assert.equal(caravan.empty, true); // honest empty, no invented cargo
    const sale = await d("services-sparks", "classify",
      { origin: "user_dtu_sale" });
    assert.equal(sale.ok, false); assert.equal(sale.recordOnly, true);
    const before = sparksOf(db);
    assert.equal((await d("services-sparks", "award",
      { origin: "creator_storefront", amount: 50 })).ok, false);
    assert.equal(sparksOf(db), before); // CC-territory award moved nothing
    assert.equal(ccOf(db), 777);

    // Unlisted/unpriced never gets a fallback price.
    assert.equal((await d("world-market-sparks", "buy",
      { resourceId: "unobtainium" })).reason,
      "not-listed-here-no-fallback-price");
    assert.equal((await d("world-market-screen", "screen",
      { market: { listings: [{ resourceId: "iron" }] } })).reason,
      "invalid_listing_row");
    const emptyScreen = await d("world-market-screen", "screen", {},
      "TEST-u", null);
    assert.equal(emptyScreen.ok, true); assert.equal(emptyScreen.empty, true);
    assert.equal(emptyScreen.source, "none-honest-empty");

    // Licence gate: blocked_pending / raw Mixamo in_game_only / unknown
    // never tradeable or placeable, on every exchange-adjacent path.
    const raw = { id: "raw", meta: { source: "mixamo", file: "x.fbx" },
      data: book.data };
    assert.equal((await d("spellbook-dtu", "sell",
      { dtu: raw, price: 10 })).reason, "LICENSE_IN_GAME_ONLY");
    const blockedPub = await d("spellbook-dtu", "publish",
      { dtu: { id: "b", meta: { license_class: "blocked_pending" },
        data: book.data } });
    assert.equal(blockedPub.ok, false);
    assert.equal(blockedPub.reason, "licence-blocked_pending-not-tradeable");
    assert.equal((await d("spellbook-dtu", "sell",
      { dtu: { id: "b", meta: { license_class: "blocked_pending" },
        data: book.data }, price: 10 })).reason,
      "licence-blocked_pending-not-tradeable");
    assert.equal((await d("spellbook-dtu", "sell",
      { dtu: { id: "u", meta: {}, data: book.data }, price: 10 })).ok,
      false); // unknown licence never sells either
    assert.match((await d("dtu-world-objects", "describe",
      { dtu: { id: "m", meta: { source: "mixamo", file: "hero.fbx" } } }))
      .reason, /mixamo/);
    assert.match((await d("dtu-world-objects", "describe",
      { dtu: { id: "b", meta: { license_class: "blocked_pending" } } }))
      .reason, /blocked/);
    assert.match((await d("dtu-world-objects", "describe",
      { dtu: { id: "u", meta: {} } })).reason, /unknown/);
    const evo = await d("evo-asset-provenance", "record", { event:
      { kind: "loot", itemId: "x", deathId: "d1", actorId: "spoof",
        meta: { license_class: "blocked_pending" } } });
    assert.equal(evo.record.tradeable, false);
    assert.equal(evo.record.actorId, "TEST-u"); // actor forced from ctx
    assert.equal(evo.record.minted, false);

    // Identity spoofing: payload buyer/visitor/sender never trusted.
    const sell = await d("spellbook-dtu", "sell",
      { dtu: { ...book, ownerId: "someone" }, buyerId: "victim", price: 50 });
    assert.equal(sell.buyerId, "TEST-u");
    assert.equal(sell.status, "recorded_money_off");
    assert.equal(sell.ccMoved, 0); assert.equal(sell.moneyMoved, 0);
    const free = await d("spellbook-dtu", "sell",
      { dtu: book, price: 0 }, "TEST-spellbook-dtu");
    assert.equal(free.status, "recorded_free"); // price-0 stays valid
    const denied = await d("housing", "access", { visitorId: "owner-1",
      house: { id: "h1", user_id: "owner-1", visibility: "private",
        district_id: "concordia-hub:plaza" } });
    assert.equal(denied.ok, false); assert.equal(denied.access, "denied");
    const buy = await d("world-market-sparks", "buy",
      { resourceId: "iron", quantity: 1, userId: "victim" });
    assert.equal(buy.ok, true);
    assert.equal(db.prepare(
      "SELECT COUNT(*) n FROM player_inventory WHERE user_id='victim'")
      .get().n, 0);
    assert.equal(ccOf(db), 777);

    // Housing rent/upkeep stay null honest (no substrate system).
    const desc = await d("housing", "descriptor", { house:
      { id: "h1", user_id: "owner-1", visibility: "friends",
        district_id: "concordia-hub:plaza" } });
    assert.equal(desc.house.rent, null);
    assert.equal(desc.house.upkeepSparks, null);
    assert.match(desc.house.rentReason, /none-invented/);
    assert.equal(desc.house.townAnchored, true);
    const summary = await d("housing", "summary", { houses: [] });
    assert.equal(summary.empty, true); assert.equal(summary.rentTotal, null);

    // Lens portal: unknown lens refused; skill gate from portal row.
    assert.equal((await d("lens-districts", "transition",
      { lensId: "not-a-real-lens-xyz", skillLevel: 99 })).reason,
      "lens-not-in-registry");
    const registry = await d("lens-districts", "registry");
    const gated = registry.portals.find((p) => p.requiredSkillLevel > 0);
    assert.ok(gated, "a skill-gated portal row exists");
    assert.equal((await d("lens-districts", "transition",
      { lensId: gated.lensId, skillLevel: 0 })).reason,
      "skill-level-too-low");
    assert.equal((await d("lens-districts", "transition",
      { lensId: gated.lensId,
        skillLevel: gated.requiredSkillLevel })).ok, true);

    // Reputation: missing tier = neutral-labelled, modifier exactly the
    // module's; hated refuses the vendor outright.
    const neutral = await d("reputation-effects", "price",
      { priceSparks: 100 });
    assert.equal(neutral.tier, "neutral");
    assert.equal(neutral.modifierApplied, 1);
    assert.equal(neutral.priceSparks, 100);
    assert.equal((await d("reputation-effects", "price",
      { priceSparks: 100, tier: "hated" })).reason,
      "vendor-refuses-hated-standing");

    // DB systems refuse honestly with no db; standing no-record is
    // score-null neutral-labelled, never invented.
    for (const [system, action, input] of [
      ["world-market-sparks", "list", {}],
      ["services-sparks", "award", { origin: "quest_reward", amount: 5 }],
      ["services-sparks", "repair", { item: gear }],
    ]) {
      const r = await d(system, action, input, "TEST-u", null);
      assert.equal(r.ok, false, system);
      assert.equal(r.reason, "db_unavailable", system);
    }
    const panel = await d("standing-panel", "panel");
    assert.ok(panel.count > 0);
    assert.equal(panel.recorded, 0);
    assert.equal(panel.rows[0].score, null);
    assert.equal(panel.rows[0].label, "no-record-neutral-labelled");
    assert.equal(panel.rows[0].invented, false);

    // Hub honest states: emote gap named, cooldown enforced, unknown
    // travel world refused, empty markers honest, sanctuary combat
    // refused with gore suppressed.
    assert.equal((await d("emotes", "perform",
      { emote: "hug", nowMs: 0 }, "TEST-emote-gap")).reason,
      "emote-gap-no-clip");
    await d("emotes", "perform", { emote: "wave", nowMs: 0 }, "TEST-cd");
    assert.equal((await d("emotes", "perform",
      { emote: "wave", nowMs: 10 }, "TEST-cd")).reason, "emote-cooldown");
    assert.equal((await d("travel-book", "discover",
      { worldId: "nope-world" })).reason, "unknown-world");
    const markers = await d("world-map", "markers");
    assert.equal(markers.empty, true); assert.equal(markers.count, 0);
    // Hub zones are concordia-hub zones: gore suppression is scoped to
    // that world, so dispatch there (TEST-world would not suppress).
    const combat = await dispatchConcordiaSystem({ db, userId: "TEST-u",
      worldId: "concordia-hub", system: "hub-zones", action: "combat",
      input: { x: 60, z: 40 }, flags: { "cf.hub.zones": true } });
    assert.equal(combat.kind, "sanctuary");
    assert.equal(combat.combat, false);
    assert.equal(combat.goreSuppressed, true);
    const towns = await d("hub-towns", "derive");
    assert.equal(towns.counts.towns, 4);
    assert.ok(towns.counts.buildingsCovered > 0);
  } finally { db.close(); }
});

test("gateway websocket concordia:system path: hub + economy + housing/lens", async () => {
  const { WebSocket } = serverDep("ws");
  const helloFlags = {
    "cf.net.systemClient": true, // Pass 3 master gate (gateway-enforced)
    "cf.hub.zones": true, "cf.economy.worldMarketSparks": true,
    "cf.economy.housing": true, "cf.economy.lensDistricts": true };
  const db = testDb();
  const server = http.createServer();
  const gateway = mountGodotGateway(server, {
    verifyToken: (t) => (t === "good" ? { userId: "TEST-gateway" } : null),
    getUser: (id) => ({ id, username: "tester" }),
    getHelloFlags: () => helloFlags,
    db,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/godot-ws`);
  const frames = [];
  ws.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
  const waitFor = async (requestId) => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const f = frames.find((x) => x.evt === "concordia:system:result"
        && x.data.requestId === requestId);
      if (f) return f.data;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timeout ${requestId}: ${JSON.stringify(frames)}`);
  };
  try {
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } }));
    const calls = [
      ["gw-hub", "hub-zones", "combat", { x: 60, z: 40 }, "concordia-hub"],
      ["gw-economy", "world-market-sparks", "buy",
        { resourceId: "iron", quantity: 1, userId: "victim" }],
      ["gw-housing", "housing", "access", { visitorId: "owner-1",
        house: { id: "h1", user_id: "owner-1", visibility: "private",
          district_id: "concordia-hub:plaza" } }],
      ["gw-lens", "lens-districts", "transition",
        { lensId: "not-a-real-lens-xyz", skillLevel: 99 }],
    ];
    for (const [requestId, system, action, input, worldId] of calls) {
      ws.send(JSON.stringify({ evt: "concordia:system", data: {
        system, action, worldId: worldId ?? "TEST-world",
        input, requestId } }));
      const res = await waitFor(requestId);
      assert.equal(res.system, system);
      if (system === "hub-zones") {
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.combat, false); // sanctuary refusal over the wire
        assert.equal(res.goreSuppressed, true);
      }
      if (system === "world-market-sparks") {
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.ccMoved, 0);
        // Buyer was the socket user, not the payload victim.
        assert.equal(db.prepare(
          "SELECT COUNT(*) n FROM player_inventory WHERE user_id='victim'")
          .get().n, 0);
        assert.equal(ccOf(db, "TEST-gateway"), 777);
      }
      if (system === "housing") {
        assert.equal(res.ok, false); // spoofed visitor denied over the wire
        assert.equal(res.access, "denied");
      }
      if (system === "lens-districts") {
        assert.equal(res.ok, false);
        assert.equal(res.reason, "lens-not-in-registry");
      }
    }
    // Flag-off through the gateway refuses too (legacy path untouched).
    ws.send(JSON.stringify({ evt: "concordia:system", data: {
      system: "emotes", action: "perform", worldId: "TEST-world",
      input: { emote: "wave" }, requestId: "gw-flag-off" } }));
    const off = await waitFor("gw-flag-off");
    assert.equal(off.ok, false); assert.equal(off.reason, "flag_off");
  } finally {
    ws.close(); gateway.close(); db.close();
    await new Promise((r) => server.close(r));
  }
});

test("structural: phase2 module imports exactly the 22 wire modules, no circular deps, library rows excluded", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-phase2.js"), "utf8");
  const imports = [...src.matchAll(/from "\.\/(concordia-[a-z0-9-]+)\.js"/g)]
    .map((m) => m[1]).filter((n) => n !== "concordia-system-consumer");
  assert.equal(imports.length, 22, imports.join(","));
  assert.equal(new Set(imports).size, 22);
  for (const lib of ["concordia-heap-download-budget",
    "concordia-renderer-reduction", "concordia-threads-spike",
    "concordia-webgpu-spike"])
    assert.ok(!imports.includes(lib), lib);
  assert.doesNotMatch(src, /^import[^\n]*(unity-bridge|domains\/|gateway)/m);
  assert.equal((src.match(/^reg\(/gm) || []).length, 22);
  const index = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-index.js"), "utf8");
  assert.match(index, /^import "\.\/concordia-integration-phase2\.js";/m);
});

test("structural C#: all 31 Phase-2 classes described, probes invoke behaviour, flags exist, panel routes wired", () => {
  const comp = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.Phase2.cs"), "utf8");
  const core = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.cs"), "utf8");
  const flagsSrc = fs.readFileSync(
    path.join(AURA, "ConcordiaFlags.cs"), "utf8");
  assert.match(comp, /static partial void AddPhase2\(List<Descriptor> systems\)/);
  const classes = ["AcademyObservatory", "CrownRoads", "Emotes",
    "FamilyResolver", "GateTransition", "HeapDownloadBudget",
    "HubKitFamilies", "IndustrialDistricts", "MarketPlazaAnchors",
    "NpcBodies", "OrganicPlacement", "RendererReduction", "SkinnedLod",
    "ThreadsSpike", "WebgpuSpike", "WorldMap", "CaravanTradeHud",
    "DtuWorldObjects", "DualWalletHud", "EvoAssetProvenance",
    "LensDistricts", "ProgressionPresentation", "ReducedMotionAudit",
    "ReputationEffects", "ServicesSparks", "SpellbookDtu",
    "SubtitlesTextScale", "UiSounds", "WorldMarketScreen",
    "WorldMarketSparks", "WoundStates"];
  assert.equal(classes.length, 31);
  for (const name of classes) {
    assert.ok(comp.includes(`typeof(${name})`), `${name} descriptor missing`);
    const line = comp.split("\n").find((l) => l.includes(`typeof(${name})`));
    const beyondTypeof = line.replace(`typeof(${name})`, "");
    assert.ok(beyondTypeof.includes(`${name}.`)
      || beyondTypeof.includes(`new ${name}`),
      `${name} probe does not invoke behaviour: ${line}`);
  }
  assert.equal((comp.match(/systems\.Add\(D\(/g) || []).length, 31);
  assert.equal((comp.match(/, true\)\); \/\//g) || []).length, 3,
    "exactly 3 library descriptors");
  assert.equal((comp.match(/, false\)\); \/\//g) || []).length, 28,
    "exactly 28 wire descriptors");
  for (const lib of ["HeapDownloadBudget", "RendererReduction",
    "ThreadsSpike"]) {
    const line = comp.split("\n").find((l) => l.includes(`typeof(${lib})`));
    assert.match(line, /, true\)\); \/\//, `${lib} must be library`);
  }
  const flagConsts = [...comp.matchAll(/ConcordiaFlags\.(\w+)/g)]
    .map((m) => m[1]);
  assert.ok(flagConsts.length >= 31);
  for (const c of new Set(flagConsts.filter((x) => x !== "On")))
    assert.ok(flagsSrc.includes(`const string ${c} =`),
      `ConcordiaFlags.${c} does not exist`);
  // Panel descriptors are Phase 1 (Enabled gate) — not duplicated here;
  // Phase 2 adds the post-hello flag-gated refresh trigger instead.
  assert.ok(!comp.includes("typeof(VendorPanel)"));
  assert.ok(!comp.includes("typeof(StorefrontPanel)"));
  assert.match(comp, /static partial void RefreshPanelsOnHello\(\)/);
  assert.match(comp, /ConcordiaFlags\.EconVendors/);
  assert.match(comp, /ConcordiaFlags\.EconStores/);
  assert.match(comp, /EnsurePanels\(hud\.gameObject\)/);
  assert.match(comp, /panel\.Refresh\(\)/);
  assert.match(comp, /panel\.Refresh\(null\)/);
  assert.match(core, /static partial void RefreshPanelsOnHello\(\);/);
  assert.match(core, /RefreshPanelsOnHello\(\);\s*\n\s*return LastSnapshotLine;/);
  assert.match(core, /host\.AddComponent<VendorPanel>\(\)/);
  assert.match(core, /host\.AddComponent<StorefrontPanel>\(\)/);
  // Existing panel route wiring, pinned structurally: vendor catalog +
  // Sparks buy route; storefront creative-marketplace routes with
  // record-only status while money is off. No CC route in either panel.
  const vendor = fs.readFileSync(path.join(AURA, "VendorPanel.cs"), "utf8");
  assert.match(vendor, /ConcordRest\.Get\("\/api\/npc-shop\/catalog"\)/);
  assert.match(vendor, /ConcordRest\.Post\(\s*"\/api\/npc-shop\/" \+ Uri\.EscapeDataString\(npcId\) \+ "\/buy"/);
  assert.match(vendor, /402/);
  assert.match(vendor, /ConcordiaFlags\.EconVendors/);
  const storefront = fs.readFileSync(
    path.join(AURA, "StorefrontPanel.cs"), "utf8");
  assert.match(storefront,
    /"\/api\/creative-marketplace\/artifacts\?limit=50"/);
  assert.match(storefront,
    /"\/api\/creative-marketplace\/artifacts\/" \+ artifactId \+ "\/purchase"/);
  assert.match(storefront, /recordOnly/);
  assert.match(storefront, /no coin moved \(money off\)/);
  assert.match(storefront, /ConcordiaFlags\.EconStores/);
  for (const panel of [vendor, storefront])
    assert.doesNotMatch(panel, /concord_coin|ConcordCoin.*[Ss]pend|ccMoved[^0]/);
});
