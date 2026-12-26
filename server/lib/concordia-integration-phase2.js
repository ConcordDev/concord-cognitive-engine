// server/lib/concordia-integration-phase2.js
//
// Concordia integration Phase 2 (B8 hub/world + B9 economy/housing/lens
// portals): explicit adapters registering every Phase-2 wire module with
// the shared concordia:system consumer (concordia-system-consumer.js).
// Each operation executes real module behaviour on validated input;
// stateful stores live in ctx.state (per system/user/world, forgotten on
// disconnect — occupancy/cooldown/book state is therefore session state,
// persistence remains caller-side where the module says so).
// Flags verified against unity-bridge CONCORDIA_HELLO_FLAGS + module
// headers + ConcordiaFlags constants (inventory corrections:
// industrial-districts cf.gear.forgePanel. -> cf.hub.industrialDistricts,
// market-plaza-anchors cf.econ.vendors -> cf.hub.marketPlaza,
// dtu-world-objects terminal dot dropped -> cf.economy.dtuWorldObjects).
// Library-by-design rows are NOT registered: concordia-heap-download-
// budget (PF-06, build/download pipeline gate), concordia-renderer-
// reduction (PF-P08, editor/perf scene analysis), concordia-threads-spike
// (PF-05, COOP/COEP deploy-gate probe), concordia-webgpu-spike (PF-04,
// renderer boot diagnostics) — build/deploy/probe tools, no runtime
// player path; future consumers named in the integration inventory.
// Money off / CC record-only (consumer guard + per-module refusals):
// Sparks move only where the module is a Sparks module, on real listing/
// catalog rows or DB rows; unlisted/unpriced is refused, never given a
// fallback price. Licence gate is enforced by the modules on spellbook/
// DTU-object/provenance paths (blocked_pending / raw in_game_only never
// tradeable). Housing rent/upkeep stay null (no substrate system).
// Identity (buyer/owner/visitor/actor/sender) is forced from ctx.userId;
// payload identity fields are never trusted. Hub descriptors derive from
// the real city-layout/zones content files by default (caller may supply
// its own real layout/zones rows); absent data is an honest refusal or
// honest empty, never invented settlements/markers/prices.
// This file must not import unity-bridge/domains/gateway (circular);
// gateway+domain import the index.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerConcordiaSystem } from "./concordia-system-consumer.js";
import { createEmoteService } from "./concordia-emotes.js";
import { deriveTowns } from "./concordia-hub-towns.js";
import { zoneRegistry, combatRuleAt, districtAt } from "./concordia-hub-zones.js";
import { industrialAnchors } from "./concordia-industrial-districts.js";
import { districtAnchors, createAnchorRegistry } from "./concordia-market-plaza-anchors.js";
import { createTravelBookStore } from "./concordia-travel-book.js";
import { layoutBounds, project, unproject, deriveMarkers, minimapPoint } from "./concordia-world-map.js";
import { caravanState, caravanTradeSummary, caravanHud } from "./concordia-caravan-trade-hud.js";
import { describeWorldObject, describeWorldObjects } from "./concordia-dtu-world-objects.js";
import { deriveDualWallet, walletSpendDecision } from "./concordia-dual-wallet-hud.js";
import { provenanceRecord, provenanceRecords } from "./concordia-evo-asset-provenance.js";
import { housingDescriptor, housingAccess, housingSummary } from "./concordia-housing.js";
import { lensDistrictRegistry, validatePortalTransition } from "./concordia-lens-districts.js";
import { progressionPresentationEvents } from "./concordia-progression-presentation.js";
import { reputationEffects, applyReputationPrice, reputationAccessGate } from "./concordia-reputation-effects.js";
import { repairQuote, repairWithSparks, classifyReward, awardRewardSparks } from "./concordia-services-sparks.js";
import { buildSkillSheet } from "./concordia-skill-sheet.js";
import { publishSpellbook, sellSpellbookIntent, useSpellbook } from "./concordia-spellbook-dtu.js";
import { standingPanel, standingForCountry } from "./concordia-standing-panel.js";
import { resolveUiCue, uiCueInventory } from "./concordia-ui-sounds.js";
import { buildMarketScreen, marketScreenSummary } from "./concordia-world-market-screen.js";
import { listWorldMarket, quoteWorldMarket, buyWithSparks, sellForSparks } from "./concordia-world-market-sparks.js";

const bad = (field) => ({ ok: false, reason: "invalid_input", field });
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isArr = (v) => Array.isArray(v);
const nowOf = (ctx, input) => (Number.isFinite(input.nowMs) ? input.nowMs : ctx.now);
function stateful(ctx, key, factory) {
  if (!ctx.state.has(key)) ctx.state.set(key, factory());
  return ctx.state.get(key);
}
const needDb = (ctx) => (ctx.db ? null
  : { ok: false, reason: "db_unavailable",
      note: "this system reads/writes server tables; no db in dispatch ctx, refusing rather than inventing balances/listings" });
function reg(id, ticket, flag, operations) {
  registerConcordiaSystem({ id, ticket, flag, phase: 2, operations });
}
const op = (run) => ({ run });

// Real content defaults (hub layout/zones, lens registry ids, canon
// countries), lazily read once; caller-supplied real rows override. A
// missing content file is an honest *_unavailable refusal, never a
// fabricated substitute.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cache = new Map();
function readJson(rel) {
  if (!cache.has(rel)) {
    try { cache.set(rel, JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"))); }
    catch { cache.set(rel, null); }
  }
  return cache.get(rel);
}
function layoutOf(input) {
  if (isObj(input.layout) && isArr(input.layout.buildings))
    {return { layout: input.layout, source: "caller-supplied layout rows" };}
  const layout = readJson("content/world/concordia-hub/city-layout.json");
  return layout && isArr(layout.buildings)
    ? { layout, source: "content/world/concordia-hub/city-layout.json" }
    : { layout: null, source: null };
}
const noLayout = () => ({ ok: false, reason: "layout_unavailable",
  note: "no caller layout rows and hub city-layout content unreadable; refusing rather than inventing districts/buildings" });
function zonesOf(input) {
  if (isArr(input.zones)) return { zones: input.zones, source: "caller-supplied zone rows" };
  const zones = readJson("content/world/concordia-hub/zones.json");
  return isArr(zones)
    ? { zones, source: "content/world/concordia-hub/zones.json" }
    : { zones: null, source: null };
}
function lensIdsOf(input) {
  if (isArr(input.lensIds) && input.lensIds.every((x) => typeof x === "string"))
    {return { lensIds: [...new Set(input.lensIds)], source: "caller-supplied registry ids" };}
  if (!cache.has("lensIds")) {
    try {
      const src = fs.readFileSync(
        path.join(ROOT, "concord-frontend/lib/lens-registry.ts"), "utf8");
      cache.set("lensIds",
        [...new Set([...src.matchAll(/\bid:\s*['"]([a-z0-9-]+)['"]/g)]
          .map((m) => m[1]))]);
    } catch { cache.set("lensIds", null); }
  }
  const lensIds = cache.get("lensIds");
  return lensIds?.length
    ? { lensIds, source: "concord-frontend/lib/lens-registry.ts" }
    : { lensIds: null, source: null };
}
function countriesOf(input) {
  if (isArr(input.countries))
    {return { countries: input.countries, source: "caller-supplied country rows" };}
  if (!cache.has("countries")) {
    const base = path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/Canon");
    const out = [];
    try {
      for (const world of fs.readdirSync(base)) {
        const rows = readJson(path.relative(ROOT,
          path.join(base, world, "countries.json")));
        if (isArr(rows)) for (const r of rows) out.push({ ...r, world_id: world });
        else if (isArr(rows?.countries))
          {for (const r of rows.countries) out.push({ ...r, world_id: world });}
      }
    } catch { /* honest empty below */ }
    cache.set("countries", out.length ? out : null);
  }
  const countries = cache.get("countries");
  return countries
    ? { countries, source: "Canon/*/countries.json (unity Resources)" }
    : { countries: null, source: null };
}
const xz = (input) => Number.isFinite(input.x) && Number.isFinite(input.z);

// ---- B8 hub / world -------------------------------------------------------

reg("emotes", "AN-09", "cf.anim.emotes", {
  perform: op((ctx, input) => {
    if (typeof input.emote !== "string" || !input.emote) return bad("emote");
    // Sender is the authenticated user; payload userId never trusted.
    return stateful(ctx, "service", () => createEmoteService())
      .perform({ userId: ctx.userId, emote: input.emote, nowMs: nowOf(ctx, input) });
  }),
  deliver: op((ctx, input) => {
    if (!isArr(input.recipientIds)
        || !input.recipientIds.every((x) => typeof x === "string"))
      {return bad("recipientIds");}
    // Block/mute rows are caller (server-side) safety data; absent rows =
    // module's named unfiltered result, never a claimed filter.
    let safetyStore = null;
    if (isObj(input.safety)) {
      const rows = input.safety;
      safetyStore = {
        blockedFor: (id) => isArr(rows[id]?.blocked) ? rows[id].blocked : [],
        mutedFor: (id) => (isArr(rows[id]?.muted) ? rows[id].muted : [])
          .map((targetId) => ({ targetId })),
      };
    }
    const r = stateful(ctx, "service", () => createEmoteService())
      .deliverTo({ senderId: ctx.userId, recipientIds: input.recipientIds, safetyStore });
    return { ok: true, senderId: ctx.userId, ...r,
      safetySource: safetyStore ? "caller-supplied block/mute rows" : "none supplied" };
  }),
});

reg("hub-towns", "CP-W07", "cf.hub.towns", {
  derive: op((ctx, input) => {
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    return { ok: true, source, ...deriveTowns(layout) };
  }),
});

reg("hub-zones", "CP-W06", "cf.hub.zones", {
  registry: op((ctx, input) => {
    const { zones, source } = zonesOf(input);
    if (!zones) {return { ok: false, reason: "zones_unavailable",
      note: "no caller zone rows and hub zones content unreadable; no authored zone invented" };}
    const registry = zoneRegistry(zones);
    return { ok: true, source, zones: registry, count: registry.length,
      empty: registry.length === 0,
      emptyReason: registry.length === 0 ? "no-authored-zones-honest-empty" : null };
  }),
  combat: op((ctx, input) => {
    if (!xz(input)) return bad("x/z");
    const { zones, source } = zonesOf(input);
    if (!zones) return { ok: false, reason: "zones_unavailable" };
    return { ok: true, source,
      ...combatRuleAt(zoneRegistry(zones), input.x, input.z,
        ctx.worldId ?? "concordia-hub") };
  }),
  district: op((ctx, input) => {
    if (!xz(input)) return bad("x/z");
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const d = districtAt(layout, input.x, input.z);
    return d ? { ok: true, source, ...d }
      : { ok: false, reason: "no-district-centroids-honest-empty", source };
  }),
});

reg("industrial-districts", "CP-W05", "cf.hub.industrialDistricts", {
  anchors: op((ctx, input) => {
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    return { ok: true, source, ...industrialAnchors(layout) };
  }),
});

reg("market-plaza-anchors", "CP-W03", "cf.hub.marketPlaza", {
  anchors: op((ctx, input) => {
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const districtIds = isArr(input.districtIds)
      && input.districtIds.every((x) => typeof x === "string")
      ? input.districtIds
      : ["concordia-hub:market", "concordia-hub:plaza"];
    const anchors = districtAnchors(layout, districtIds);
    return { ok: true, source, districtIds, anchors, count: anchors.length,
      empty: anchors.length === 0,
      emptyReason: anchors.length === 0
        ? "no-buildings-in-districts-honest-empty" : null };
  }),
  capacity: op((ctx, input) => {
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    return { ok: true, source, ...anchorRegistry(ctx, layout).capacity(),
      stateKind: "per-session consumer state; persistence caller-side" };
  }),
  assign: op((ctx, input) => {
    if (typeof input.anchorId !== "string" || typeof input.occupantId !== "string"
        || typeof input.kind !== "string")
      {return bad("anchorId/occupantId/kind");}
    const { layout } = layoutOf(input);
    if (!layout) return noLayout();
    // Record-only binding (module moves no money); assigner is ctx user.
    const r = anchorRegistry(ctx, layout).assign(
      { anchorId: input.anchorId, occupantId: input.occupantId, kind: input.kind });
    return r.ok ? { ...r, assignedBy: ctx.userId, ccMoved: 0 } : r;
  }),
  release: op((ctx, input) => {
    if (typeof input.anchorId !== "string") return bad("anchorId");
    const { layout } = layoutOf(input);
    if (!layout) return noLayout();
    return { ...anchorRegistry(ctx, layout).release(input.anchorId),
      releasedBy: ctx.userId };
  }),
});
// Registry is rebuilt when the layout building set changes, so a caller
// layout never inherits occupancy recorded against different anchors.
function anchorRegistry(ctx, layout) {
  const fp = layout.buildings.map((b) => b.id).join(",");
  const held = ctx.state.get("anchorRegistry");
  if (!held || held.fp !== fp) {
    const fresh = { fp, registry: createAnchorRegistry(layout) };
    ctx.state.set("anchorRegistry", fresh);
    return fresh.registry;
  }
  return held.registry;
}

reg("travel-book", "WF-W30", "cf.hub.travelBook", {
  discover: op((ctx, input) => {
    if (typeof input.worldId !== "string" || !input.worldId) return bad("worldId");
    // Book owner is the authenticated user; destination validated by the
    // module against the canon world set (unknown world refused).
    return stateful(ctx, "book", () => createTravelBookStore()).discover({
      userId: ctx.userId, worldId: input.worldId, nowMs: nowOf(ctx, input),
      via: typeof input.via === "string" && input.via.length <= 32
        ? input.via : "gate" });
  }),
  book: op((ctx) => ({ ok: true,
    ...stateful(ctx, "book", () => createTravelBookStore()).book(ctx.userId),
    stateKind: "per-session consumer state; persistence adapter caller-side" })),
  isDiscovered: op((ctx, input) => {
    if (typeof input.worldId !== "string") return bad("worldId");
    return { ok: true, worldId: input.worldId,
      discovered: stateful(ctx, "book", () => createTravelBookStore())
        .isDiscovered(ctx.userId, input.worldId) };
  }),
});

reg("world-map", "AU-W31", "cf.hub.worldMap", {
  bounds: op((ctx, input) => {
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const bounds = layoutBounds(layout);
    return bounds ? { ok: true, source, bounds }
      : { ok: false, reason: "layout-has-no-positions-honest-empty", source };
  }),
  project: op((ctx, input) => {
    if (!xz(input)) return bad("x/z");
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const bounds = layoutBounds(layout);
    if (!bounds) return { ok: false, reason: "layout-has-no-positions-honest-empty" };
    return { ok: true, source, bounds, ...project(bounds, input.x, input.z) };
  }),
  unproject: op((ctx, input) => {
    if (!Number.isFinite(input.u) || !Number.isFinite(input.v)) return bad("u/v");
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const bounds = layoutBounds(layout);
    if (!bounds) return { ok: false, reason: "layout-has-no-positions-honest-empty" };
    return { ok: true, source, bounds, ...unproject(bounds, input.u, input.v) };
  }),
  markers: op((ctx, input) => {
    // Markers only from records supplied (discovered gates / occupied
    // anchors / quest markers); absent records = honest empty, no pins.
    for (const k of ["discoveredGates", "anchors", "questMarkers"])
      {if (input[k] !== undefined && !isArr(input[k])) return bad(k);}
    if (input.gatePositions !== undefined && !isObj(input.gatePositions))
      {return bad("gatePositions");}
    const markers = deriveMarkers({
      discoveredGates: input.discoveredGates ?? [],
      gatePositions: input.gatePositions ?? {},
      anchors: input.anchors ?? [],
      questMarkers: input.questMarkers ?? [] });
    return { ok: true, markers, count: markers.length,
      empty: markers.length === 0,
      emptyReason: markers.length === 0
        ? "no-discovered-gates-anchors-or-quest-markers-honest-empty" : null };
  }),
  minimap: op((ctx, input) => {
    if (!isObj(input.player) || !xz(input.player)
        || !isObj(input.target) || !xz(input.target)
        || !Number.isFinite(input.radiusM) || input.radiusM <= 0)
      {return bad("player/target/radiusM");}
    return { ok: true, ...minimapPoint(input.player, input.target, input.radiusM) };
  }),
});

// ---- B9 economy / housing / lens portals ----------------------------------

reg("caravan-trade-hud", "SY-G17", "cf.hud.caravanTrade", {
  state: op((ctx, input) => {
    if (typeof input.fromId !== "string" || typeof input.toId !== "string")
      {return bad("fromId/toId");}
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const r = caravanState(layout, { fromId: input.fromId, toId: input.toId,
      progress: Number.isFinite(input.progress) ? input.progress : 0 });
    return { ...r, source };
  }),
  summary: op((ctx, input) => {
    if (!isArr(input.cargo)) return bad("cargo");
    // Sparks-only from priced cargo rows; unpriced named, CC refused
    // (module-enforced). Prices are the caller rows' own, none invented.
    return { ok: true, ...caravanTradeSummary(input.cargo) };
  }),
  hud: op((ctx, input) => {
    if (typeof input.fromId !== "string" || typeof input.toId !== "string")
      {return bad("fromId/toId");}
    if (input.cargo !== undefined && !isArr(input.cargo)) return bad("cargo");
    const { layout, source } = layoutOf(input);
    if (!layout) return noLayout();
    const r = caravanHud(layout, { fromId: input.fromId, toId: input.toId,
      progress: Number.isFinite(input.progress) ? input.progress : 0,
      cargo: input.cargo ?? [] });
    return { ...r, source };
  }),
});

reg("dtu-world-objects", "CI-05", "cf.economy.dtuWorldObjects", {
  describe: op((ctx, input) => {
    if (!isObj(input.dtu)) return bad("dtu");
    if (input.anchorIds !== undefined
        && !(isArr(input.anchorIds)
          && input.anchorIds.every((x) => typeof x === "string")))
      {return bad("anchorIds");}
    // Licence gate is the module's: blocked_pending / raw Mixamo
    // in_game_only / unknown provenance refused, never placeable.
    return describeWorldObject(input.dtu, {
      anchorId: typeof input.anchorId === "string" ? input.anchorId : null,
      anchorIds: input.anchorIds ?? [] });
  }),
  describeMany: op((ctx, input) => {
    if (!isArr(input.dtus)) return bad("dtus");
    if (input.anchorIds !== undefined && !isArr(input.anchorIds))
      {return bad("anchorIds");}
    return { ok: true, ...describeWorldObjects(input.dtus, {
      anchorId: typeof input.anchorId === "string" ? input.anchorId : null,
      anchorIds: input.anchorIds ?? [] }) };
  }),
});

reg("dual-wallet-hud", "CI-G16", "cf.economy.dualWalletHud", {
  derive: op((ctx, input) => {
    // Balances are caller-supplied real balance rows; absent = null +
    // named reason from the module, never an invented 0. CC record-only.
    return { ok: true, ...deriveDualWallet({
      sparks: Number.isFinite(input.sparks) ? input.sparks : null,
      concordCoinRecord: Number.isFinite(input.concordCoinRecord)
        ? input.concordCoinRecord : null,
      legacyCredits: Number.isFinite(input.legacyCredits)
        ? input.legacyCredits : null }) };
  }),
  spendDecision: op((ctx, input) => {
    if (typeof input.currency !== "string"
        || !Number.isFinite(input.amount) || input.amount <= 0)
      {return bad("currency/amount");}
    const wallet = deriveDualWallet({
      sparks: Number.isFinite(input.sparks) ? input.sparks : null,
      concordCoinRecord: Number.isFinite(input.concordCoinRecord)
        ? input.concordCoinRecord : null });
    // Decision only (no debit here); every non-Sparks denomination is
    // refused in-world by the module, ccMoved 0.
    return walletSpendDecision(wallet,
      { currency: input.currency, amount: input.amount });
  }),
});

reg("evo-asset-provenance", "CI-06", "cf.economy.evoAssetProvenance", {
  record: op((ctx, input) => {
    if (!isObj(input.event)) return bad("event");
    // Actor is the authenticated user; licence inherited, never upgraded;
    // record-only, nothing minted/listed/sold (module-enforced).
    return provenanceRecord({ ...input.event, actorId: ctx.userId });
  }),
  records: op((ctx, input) => {
    if (!isArr(input.events)) return bad("events");
    return { ok: true, ...provenanceRecords(
      input.events.map((e) => isObj(e) ? { ...e, actorId: ctx.userId } : e)) };
  }),
});

reg("housing", "CI-09", "cf.economy.housing", {
  descriptor: op((ctx, input) => {
    if (!isObj(input.house)) return bad("house");
    return housingDescriptor(input.house,
      { townDistrictIds: townDistrictIds(input) });
  }),
  access: op((ctx, input) => {
    if (!isObj(input.house)) return bad("house");
    if (input.friendIds !== undefined && !isArr(input.friendIds))
      {return bad("friendIds");}
    // Visitor is the authenticated user; payload visitorId never trusted,
    // so a private house cannot be entered by claiming to be its owner.
    return housingAccess(input.house,
      { visitorId: ctx.userId, friendIds: input.friendIds ?? [] });
  }),
  summary: op((ctx, input) => {
    if (!isArr(input.houses)) return bad("houses");
    // rentTotal stays null: no rent/upkeep system in the substrate.
    return { ok: true, ...housingSummary(input.houses,
      { townDistrictIds: townDistrictIds(input) }) };
  }),
});
function townDistrictIds(input) {
  if (isArr(input.townDistrictIds)
      && input.townDistrictIds.every((x) => typeof x === "string"))
    {return input.townDistrictIds;}
  const { layout } = layoutOf(input);
  return layout?.conceptsByDistrict
    ? Object.keys(layout.conceptsByDistrict) : [];
}

reg("lens-districts", "CI-11", "cf.economy.lensDistricts", {
  registry: op((ctx, input) => {
    const { lensIds, source } = lensIdsOf(input);
    if (!lensIds) {return { ok: false, reason: "lens_registry_unavailable",
      note: "no caller registry ids and lens-registry.ts unreadable; no portal invented" };}
    // Portals are always the substrate LENS_PORTALS rows (module default);
    // caller-supplied portal rows are never accepted, so a fake portal
    // with requiredSkillLevel 0 cannot be injected for a real lens.
    return { ok: true, source, ...lensDistrictRegistry({ lensIds }) };
  }),
  transition: op((ctx, input) => {
    if (typeof input.lensId !== "string" || !input.lensId) return bad("lensId");
    if (input.skillLevel !== undefined
        && (!Number.isFinite(input.skillLevel) || input.skillLevel < 0))
      {return bad("skillLevel");}
    const { lensIds, source } = lensIdsOf(input);
    if (!lensIds) return { ok: false, reason: "lens_registry_unavailable" };
    if (!lensIds.includes(input.lensId))
      {return { ok: false, lensId: input.lensId,
        reason: "lens-not-in-registry", source };}
    const registry = lensDistrictRegistry({ lensIds });
    return { ...validatePortalTransition(registry,
      { lensId: input.lensId, skillLevel: input.skillLevel ?? 0 }), source,
      skillLevelSource: "caller-supplied; server caller must source it from the progression record" };
  }),
});

reg("progression-presentation", "SY-02", "cf.play.progressionPresentation", {
  events: op((ctx, input) => {
    if (!isArr(input.before) || !isArr(input.after)) return bad("before/after");
    // Level derives from server exp snapshots via the module curve;
    // client-claimed levels are refused by the module.
    return { ok: true, userId: ctx.userId,
      ...progressionPresentationEvents(
        { before: input.before, after: input.after }) };
  }),
});

reg("reputation-effects", "AD-A26", "cf.standing.effects", {
  effects: op((ctx, input) => {
    // Missing/unknown tier = module's neutral-labelled result; no
    // standing is invented for a user with no reputation row.
    return { ok: true, ...reputationEffects(
      typeof input.tier === "string" ? input.tier : undefined) };
  }),
  price: op((ctx, input) => {
    if (!Number.isFinite(input.priceSparks)) return bad("priceSparks");
    // Base price is the caller listing row's own Sparks price; modifier
    // applied exactly as the module computes (tuning-pending labelled).
    return applyReputationPrice({ priceSparks: input.priceSparks,
      tier: typeof input.tier === "string" ? input.tier : undefined,
      flagOn: true,
      currency: typeof input.currency === "string" ? input.currency : "sparks" });
  }),
  gate: op((ctx, input) => {
    if (typeof input.tier !== "string") return bad("tier");
    return reputationAccessGate({ tier: input.tier,
      requiredTier: typeof input.requiredTier === "string"
        ? input.requiredTier : "neutral" });
  }),
});

reg("services-sparks", "CI-15", "cf.economy.servicesSparks", {
  quote: op((ctx, input) => {
    if (!isObj(input.item)) return bad("item");
    return { ok: true, ...repairQuote(input.item) };
  }),
  repair: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (!isObj(input.item)) return bad("item");
    // Sparks debit is the module's, against the authenticated user only;
    // CC denomination refused by the module, ccMoved 0.
    return repairWithSparks(ctx.db, { userId: ctx.userId, item: input.item,
      flagOn: true,
      currency: typeof input.currency === "string" ? input.currency : "sparks" });
  }),
  classify: op((ctx, input) => {
    if (typeof input.origin !== "string") return bad("origin");
    return classifyReward(input.origin);
  }),
  award: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.origin !== "string" || !Number.isFinite(input.amount))
      {return bad("origin/amount");}
    // CC-territory origins (user_dtu_sale/creator_storefront) and unknown
    // provenance are refused by the module; Sparks only, ctx user only.
    return awardRewardSparks(ctx.db, { userId: ctx.userId,
      origin: input.origin, amount: input.amount, flagOn: true,
      worldId: ctx.worldId });
  }),
});

reg("skill-sheet", "AD-A31", "cf.play.skillSheet", {
  sheet: op((ctx, input) => {
    if (input.skillRows !== undefined && !isArr(input.skillRows))
      {return bad("skillRows");}
    if (input.expBySkill !== undefined && !isObj(input.expBySkill))
      {return bad("expBySkill");}
    if (input.combatEvents !== undefined && !isArr(input.combatEvents))
      {return bad("combatEvents");}
    // Sheet owner is the authenticated user (combat counts attribute to
    // ctx.userId); levels derive from exp rows, never a claimed level.
    return { ok: true, userId: ctx.userId, ...buildSkillSheet({
      skillRows: input.skillRows ?? [], expBySkill: input.expBySkill ?? {},
      combatEvents: input.combatEvents ?? [], userId: ctx.userId }) };
  }),
});

reg("spellbook-dtu", "CI-07", "cf.economy.spellbookDtu", {
  publish: op((ctx, input) => {
    if (!isObj(input.dtu)) return bad("dtu");
    // Licence gate forced on inside the module; empty spellbook
    // publishes nothing. The module denial covers raw assets, so the
    // adapter additionally enforces tradeable-only for this
    // exchange-adjacent listing: declared blocked_pending / in_game_only
    // / unknown licence classes never publish or sell through here.
    const r = publishSpellbook(input.dtu);
    if (r.ok && r.licenseClass !== "tradeable")
      {return { ok: false, dtuId: r.dtuId, licenseClass: r.licenseClass,
        reason: `licence-${r.licenseClass}-not-tradeable`, moneyMoved: 0 };}
    return r;
  }),
  sell: op((ctx, input) => {
    if (!isObj(input.dtu)) return bad("dtu");
    if (input.price !== undefined
        && (!Number.isFinite(input.price) || input.price < 0))
      {return bad("price");}
    // Buyer is the authenticated user (payload buyerId never trusted);
    // record-only intent, moneyMoved/ccMoved 0 while money is off.
    // Price-0 free listings stay valid (recorded_free). Tradeable-only
    // licence enforcement as in publish (blocked_pending/in_game_only/
    // unknown never sell, even declared non-raw).
    const pub = publishSpellbook(input.dtu);
    if (pub.ok && pub.licenseClass !== "tradeable")
      {return { ok: false, dtuId: pub.dtuId, licenseClass: pub.licenseClass,
        reason: `licence-${pub.licenseClass}-not-tradeable`,
        moneyMoved: 0, ccMoved: 0 };}
    return sellSpellbookIntent(input.dtu,
      { buyerId: ctx.userId, price: input.price ?? 0 });
  }),
  use: op((ctx, input) => {
    if (!isObj(input.dtu) || typeof input.spellId !== "string")
      {return bad("dtu/spellId");}
    // Owner check is the module's against ctx.userId: claiming another
    // owner in the payload cannot make the caller the owner of record
    // for a book whose row names someone else.
    return useSpellbook(input.dtu,
      { userId: ctx.userId, spellId: input.spellId });
  }),
});

reg("standing-panel", "AD-A25", "cf.standing.panel", {
  panel: op((ctx, input) => {
    if (input.reputations !== undefined && !isObj(input.reputations))
      {return bad("reputations");}
    const { countries, source } = countriesOf(input);
    if (!countries) {return { ok: false, reason: "countries_unavailable",
      note: "no caller country rows and Canon countries unreadable; no standing invented" };}
    // No reputation record = score null + neutral-labelled no-record
    // state from the module; tier/rank only from real scores.
    return { ok: true, source, userId: ctx.userId,
      ...standingPanel({ countries, reputations: input.reputations ?? {} }) };
  }),
  country: op((ctx, input) => {
    if (typeof input.countryId !== "string") return bad("countryId");
    if (input.reputations !== undefined && !isObj(input.reputations))
      {return bad("reputations");}
    const { countries, source } = countriesOf(input);
    if (!countries) return { ok: false, reason: "countries_unavailable" };
    const panel = standingPanel(
      { countries, reputations: input.reputations ?? {} });
    return { ok: true, source, ...standingForCountry(panel, input.countryId) };
  }),
});

reg("ui-sounds", "AU-P05", "cf.audio.uiSounds", {
  resolve: op((ctx, input) => {
    if (typeof input.eventKind !== "string") return bad("eventKind");
    if (input.settings !== undefined && !isObj(input.settings))
      {return bad("settings");}
    // No UI clips exist in tree: module resolves to missing-honest with
    // real mixer gain derivation; no placeholder sound claimed playable.
    return resolveUiCue(input.eventKind,
      { settings: input.settings ?? {}, flagOn: true });
  }),
  inventory: op((ctx, input) => {
    if (input.availableAssets !== undefined && !isArr(input.availableAssets))
      {return bad("availableAssets");}
    return { ok: true, ...uiCueInventory(input.availableAssets ?? []) };
  }),
});

reg("world-market-screen", "CI-G15", "cf.economy.worldMarketScreen", {
  screen: op((ctx, input) => marketScreen(ctx, input)),
  summary: op((ctx, input) => {
    const screen = marketScreen(ctx, input);
    if (!screen.ok) return screen;
    return { ok: true, source: screen.source,
      ...marketScreenSummary(screen) };
  }),
});
// Prices only from real listing rows: caller market rows (validated) or
// DB world_market rows via CI-02 listWorldMarket. Neither = honest empty
// screen, never a fallback/invented price.
function marketScreen(ctx, input) {
  let market = null, source = null;
  if (isObj(input.market)) {
    if (!isArr(input.market.listings)) return bad("market.listings");
    for (const l of input.market.listings)
      {if (!isObj(l) || typeof l.resourceId !== "string"
          || !Number.isFinite(l.priceSparks) || l.priceSparks < 0)
        {return { ok: false, reason: "invalid_listing_row",
          note: "every shown price must come from a real listing row with a Sparks price" };}}
    market = input.market; source = "caller-supplied listing rows";
  } else if (ctx.db) {
    market = listWorldMarket(ctx.db, ctx.worldId ?? input.worldId ?? null);
    source = "world_market DB rows (CI-02 listWorldMarket)";
  }
  const screen = buildMarketScreen(market, {
    sparksBalance: Number.isFinite(input.sparksBalance)
      ? input.sparksBalance : null,
    quantity: Number.isFinite(input.quantity) ? input.quantity : 1 });
  return { ok: true, source: source ?? "none-honest-empty", ...screen,
    ccMoved: 0 };
}

reg("world-market-sparks", "CI-02", "cf.economy.worldMarketSparks", {
  list: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    return { ok: true, ...listWorldMarket(ctx.db, worldOf(ctx, input)) };
  }),
  quote: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.resourceId !== "string") return bad("resourceId");
    // Unlisted resource refused by the module (no base-price fallback);
    // CC denominations refused, ccMoved 0.
    return quoteWorldMarket(ctx.db, { worldId: worldOf(ctx, input),
      resourceId: input.resourceId, quantity: input.quantity ?? 1,
      currency: typeof input.currency === "string" ? input.currency : "sparks" });
  }),
  buy: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.resourceId !== "string") return bad("resourceId");
    // Buyer is the authenticated user; settlement Sparks-only via the
    // module against real world_market listing rows.
    return buyWithSparks(ctx.db, { userId: ctx.userId,
      worldId: worldOf(ctx, input), resourceId: input.resourceId,
      quantity: input.quantity ?? 1,
      currency: typeof input.currency === "string" ? input.currency : "sparks",
      flagOn: true });
  }),
  sell: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.resourceId !== "string") return bad("resourceId");
    return sellForSparks(ctx.db, { userId: ctx.userId,
      worldId: worldOf(ctx, input), resourceId: input.resourceId,
      quantity: input.quantity ?? 1,
      currency: typeof input.currency === "string" ? input.currency : "sparks",
      flagOn: true });
  }),
});
const worldOf = (ctx, input) => ctx.worldId
  ?? (typeof input.worldId === "string" ? input.worldId : null);
