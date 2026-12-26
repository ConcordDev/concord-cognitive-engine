// server/lib/concordia-integration-phase5.js
//
// Pass 2 catalog closure (re-audit defects 1+3): the slice systems
// the Unity client now consumes by name (hub-vendors,
// creator-storefronts), the four thin-done tickets that were done
// but not catalogued (SY-C14, CP-INT-01, CP-W12, SY-C32), and the
// five B6-B16 sweep systems with real server behaviour but no
// catalog row (SY-G08, SY-G09, SY-C37, WF-W02, AD-A27). SY-06 stays
// library (asset pipeline, meshes honest-missing) — no catalog row
// dressed as gameplay.
//
// Same rules as phases 1-4: flag-gated by the consumer (flag_off,
// module never runs), authenticated user injected as ctx.userId
// (payload identity never trusted — storefront buyer and crime-heat
// entity are ctx.userId, prices looked up server-side), money off
// (consumer guard; storefront record-only, vendor quote moves
// nothing, Sparks debit stays the existing REST buy route).
import { readFileSync } from "fs";
import { registerConcordiaSystem } from "./concordia-system-consumer.js";
import { npcVendorCatalog, npcShopQuote } from "../routes/npc-shop.js";
import { getBalances } from "./currency.js";
import { searchArtifacts, purchaseArtifact, getArtifact }
  from "../economy/creative-marketplace.js";
import { royaltyCascadePreview } from "./storefront-record.js";
import { deriveHealthBar, deriveHealthBars } from "./concordia-health-bar.js";
import { generateInterior, validateInterior }
  from "./concordia-interior-grammar.js";
import { buildLandSettlements, ANCHOR_SERVICE }
  from "./concordia-ruins-settlements.js";
import { bossRegistry, createWardenEncounter, wardenPresenter,
  applyWardenHit } from "./concordia-hollow-warden.js";
import { createContainer, containerView, transfer }
  from "./concordia-containers.js";
import { buildForgePanel, normalizeRecipe } from "./concordia-forge-panel.js";
import { normalizeSpell, createCaster, cast } from "./concordia-spellcasting.js";
import { deriveMetro, validateMetro } from "./concordia-hub-metro.js";
import { crimeHeatEvent, crimeHeatState, clearCrimeHeat }
  from "./concordia-crime-heat.js";

const bad = (field) => ({ ok: false, reason: "invalid_input", field });
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isArr = Array.isArray;
const nowOf = (ctx, input) => (Number.isFinite(input.nowMs) ? input.nowMs : ctx.now);
function stateful(ctx, key, factory) {
  if (!ctx.state.has(key)) ctx.state.set(key, factory());
  return ctx.state.get(key);
}
const needDb = (ctx) => (ctx.db ? null
  : { ok: false, reason: "db_unavailable",
      note: "this system reads/writes server tables; no db in dispatch ctx, refusing rather than inventing state" });
function reg(id, ticket, flag, operations) {
  registerConcordiaSystem({ id, ticket, flag, phase: 5, operations });
}
const op = (run) => ({ run });

// ---- Slice: vendor + storefront (CI-03 / CI-04) --------------------

reg("hub-vendors", "CI-03", "cf.econ.vendors", {
  // Real NPC_SHOPS records, same rows as GET /api/npc-shop/catalog.
  catalog: op(() => {
    const vendors = npcVendorCatalog();
    return { ok: true, enabled: true, currency: "sparks", vendors,
      count: vendors.length };
  }),
  shop: op((ctx, input) => {
    if (typeof input.npcId !== "string") return bad("npcId");
    const shop = npcVendorCatalog().find((v) => v.id === input.npcId);
    if (!shop) return { ok: false, reason: "shop_not_found" };
    // Sparks balance is the authenticated user's own, or honestly
    // null without a db — never an invented 0.
    let sparks = null;
    if (ctx.db) {
      try { sparks = getBalances(ctx.db, ctx.userId).sparks; }
      catch { sparks = null; }
    }
    return { ok: true, shop, sparks,
      sparksNote: sparks === null ? "balance-unavailable-no-db" : null };
  }),
  // Quote only (scarcity-priced, same math as buy); debit stays REST.
  quote: op((ctx, input) => {
    if (typeof input.npcId !== "string" || typeof input.itemId !== "string")
      {return bad("npcId/itemId");}
    return npcShopQuote(ctx.db, { npcId: input.npcId,
      itemId: input.itemId, quantity: input.quantity ?? 1 });
  }),
});

reg("creator-storefronts", "CI-04", "cf.econ.stores", {
  list: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    const limit = Number.isInteger(input.limit)
      ? Math.min(100, Math.max(1, input.limit)) : 50;
    const r = searchArtifacts(ctx.db, {
      creatorId: typeof input.creatorId === "string" && input.creatorId
        ? input.creatorId : undefined,
      limit, offset: 0 });
    return { ok: true, items: r.items, total: r.total,
      moneyOff: true,
      note: "listings are real creative_artifacts rows; purchases record intent only while money is off" };
  }),
  // Buyer is ctx.userId; price/tier resolved server-side by
  // purchaseArtifact. Money off + stores env on = record-only
  // intent (price-0 recorded free); otherwise its named refusal.
  recordIntent: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.artifactId !== "string" || !input.artifactId)
      {return bad("artifactId");}
    const r = purchaseArtifact(ctx.db, { buyerId: ctx.userId,
      artifactId: input.artifactId,
      tier: typeof input.tier === "string" ? input.tier : undefined });
    return r.ok ? { ...r, ccMoved: 0 } : r;
  }),
  // Labelled estimate from the DB row's own price; client-supplied
  // price is ignored by construction (never read).
  preview: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (typeof input.artifactId !== "string") return bad("artifactId");
    const artifact = getArtifact(ctx.db, input.artifactId);
    if (!artifact) return { ok: false, reason: "artifact_not_found" };
    const price = Number.isFinite(artifact.price) ? artifact.price : null;
    if (price === null) return { ok: false, reason: "invalid_price" };
    return { ok: true, artifactId: input.artifactId, listedPrice: price,
      royaltyCascadePreview: royaltyCascadePreview(price), ccMoved: 0 };
  }),
});

// ---- Thin-done catalog closure -------------------------------------

reg("enemy-health-bar", "SY-C14", "cf.hud.enemyHealthBars", {
  // Server hp/maxHp in, bar derivation out; missing hp hides the
  // bar by name. Client HUD uses the C# mirror for the live dummy.
  derive: op((ctx, input) => ({ ok: true, ...deriveHealthBar({
    hp: input.hp, maxHp: input.maxHp,
    previousHp: Number.isFinite(input.previousHp) ? input.previousHp : null,
    showAtFull: input.showAtFull === true }) })),
  deriveMany: op((ctx, input) => {
    if (!isArr(input.targets)) return bad("targets");
    const bars = deriveHealthBars(input.targets,
      { showAtFull: input.showAtFull === true });
    return { ok: true, bars, count: bars.length };
  }),
});

reg("interior-grammar", "CP-INT-01", "cf.content.interiorGrammar", {
  // Generated layout DATA from real ROOM_TEMPLATES; explicitly not
  // a placed scene (runner placement proof-blocked-runner).
  generate: op((ctx, input) => generateInterior({
    seed: Number.isFinite(input.seed) ? input.seed : 1,
    roomKinds: isArr(input.roomKinds) ? input.roomKinds : [] })),
  validate: op((ctx, input) => {
    if (!isObj(input.layout)) return bad("layout");
    return validateInterior(input.layout);
  }),
});

reg("ruins-settlements", "CP-W12", "cf.content.ruinsSettlements", {
  // Settlement SPEC derivation from caller-supplied compiled specs
  // (CP-01 rows); services only from anchor kinds present. Output
  // is spec data, not a placed scene.
  build: op((ctx, input) => {
    if (!isArr(input.specs)) return bad("specs");
    return buildLandSettlements(input.specs, {
      land: typeof input.land === "string" ? input.land : null,
      expectedCount: Number.isInteger(input.expectedCount)
        ? input.expectedCount : null,
      npcs: isArr(input.npcs) ? input.npcs : [] });
  }),
  service: op((ctx, input) => {
    if (typeof input.anchorKind !== "string") return bad("anchorKind");
    return { ok: true, anchorKind: input.anchorKind,
      service: ANCHOR_SERVICE[input.anchorKind] ?? null,
      note: ANCHOR_SERVICE[input.anchorKind]
        ? null : "unmapped anchor kind; no service invented" };
  }),
});

reg("hollow-warden", "SY-C32", "cf.combat.hollowWarden", {
  registry: op(() => ({ ok: true, ...bossRegistry() })),
  // Encounter state is per-(system,user,world) session state;
  // authored baseHp/phases from DUNGEON_ENCOUNTERS, never invented.
  create: op((ctx, input) => {
    const r = createWardenEncounter({
      partySize: Number.isInteger(input.partySize) ? input.partySize : 1,
      healthMul: Number.isFinite(input.healthMul) ? input.healthMul : 1 });
    if (!r.ok) return r;
    ctx.state.set("encounter", r.encounter);
    return { ok: true, encounter: r.encounter,
      presenter: wardenPresenter(r.encounter),
      stateKind: "per-session consumer state; persistence caller-side" };
  }),
  // Attacker is ctx.userId; damage server-validated against the
  // shared cap by the module (over-cap rejected whole).
  hit: op((ctx, input) => {
    const enc = ctx.state.get("encounter");
    if (!enc) {return { ok: false, reason: "no_encounter",
      note: "create the encounter first; no boss state invented" };}
    if (!Number.isFinite(input.damage)) return bad("damage");
    const r = applyWardenHit(enc, { userId: ctx.userId, damage: input.damage });
    return r.ok ? { ...r, presenter: wardenPresenter(enc) } : r;
  }),
  present: op((ctx) => {
    const enc = ctx.state.get("encounter");
    if (!enc) return { ok: false, reason: "no_encounter" };
    return { ok: true, presenter: wardenPresenter(enc) };
  }),
});

// ---- B6-B16 sweep: real behaviour, previously uncatalogued ---------

reg("containers", "SY-G08", "cf.gear.containers", {
  // Capacity caller-supplied (no canon size); containers live in
  // per-session state keyed by id. Persistence stays caller-db.
  create: op((ctx, input) => {
    const r = createContainer({ id: input.id, capacity: input.capacity,
      rows: isArr(input.rows) ? input.rows : [] });
    if (!r.ok) return r;
    stateful(ctx, "containers", () => new Map()).set(r.container.id, r.container);
    return { ok: true, view: containerView(r.container),
      stateKind: "per-session consumer state; persistence caller-side" };
  }),
  view: op((ctx, input) => {
    const c = stateful(ctx, "containers", () => new Map()).get(input.id);
    if (!c) return { ok: false, reason: "unknown_container" };
    return { ok: true, view: containerView(c) };
  }),
  transfer: op((ctx, input) => {
    const map = stateful(ctx, "containers", () => new Map());
    const from = map.get(input.fromId);
    const to = map.get(input.toId);
    if (!from || !to) return { ok: false, reason: "unknown_container" };
    if (typeof input.itemId !== "string") return bad("itemId");
    const r = transfer(from, to, { itemId: input.itemId,
      quantity: input.quantity ?? 1 });
    return r.ok ? { ...r, from: containerView(from), to: containerView(to) } : r;
  }),
});

reg("forge-panel", "SY-G09", "cf.gear.forgePanel", {
  // Recipes/inventory are caller-supplied real rows (crafting API
  // shapes); empty in = honest empty panel, nothing invented.
  panel: op((ctx, input) => buildForgePanel({
    recipes: isArr(input.recipes) ? input.recipes : [],
    inventoryRows: isArr(input.inventoryRows) ? input.inventoryRows : [] })),
  normalize: op((ctx, input) => {
    if (!isObj(input.recipe)) return bad("recipe");
    return normalizeRecipe(input.recipe);
  }),
});

reg("spellcasting", "SY-C37", "cf.combat.spellcasting", {
  normalize: op((ctx, input) => {
    const spell = normalizeSpell(isObj(input.spell) ? input.spell : null);
    return spell ? { ok: true, spell }
      : { ok: false, reason: "invalid_spell_row",
          note: "spell rows must carry id, resource_bar mana|stamina, finite bar_cost (content/skills.json shape)" };
  }),
  // Caster is per-session state seeded from caller spell rows +
  // pool; empty spellbook casts nothing and says so. Real mana
  // substrate persistence is owed (named), pool is session state.
  cast: op((ctx, input) => {
    if (typeof input.spellId !== "string") return bad("spellId");
    let caster = ctx.state.get("caster");
    if (!caster || input.reset === true) {
      caster = createCaster({
        spells: isArr(input.spells) ? input.spells : [],
        mana: isObj(input.mana) ? { ...input.mana } : null,
        stamina: isObj(input.stamina) ? { ...input.stamina } : null });
      ctx.state.set("caster", caster);
    }
    const r = cast(caster, input.spellId, {
      nowMs: nowOf(ctx, input),
      castMs: Number.isFinite(input.castMs) ? input.castMs : null,
      origin: isObj(input.origin) ? input.origin : null,
      direction: isObj(input.direction) ? input.direction : null,
      projectileSpeed: Number.isFinite(input.projectileSpeed)
        ? input.projectileSpeed : null });
    return { ...r, casts: caster.casts,
      stateKind: "per-session caster; mana substrate persistence owed" };
  }),
});

function hubLayout(input) {
  if (isObj(input.layout) && isArr(input.layout.buildings))
    {return { layout: input.layout, source: "caller-supplied layout rows" };}
  try {
    const layout = JSON.parse(readFileSync(
      "content/world/concordia-hub/city-layout.json", "utf8"));
    if (layout && isArr(layout.buildings))
      {return { layout, source: "content/world/concordia-hub/city-layout.json" };}
  } catch { /* fall through to honest refusal */ }
  return { layout: null, source: null };
}

reg("hub-metro", "WF-W02", "cf.hub.metro", {
  // Derivation from the hub layout of record; table, not a built
  // road/scene (placement is editor work, proof-blocked-editor).
  derive: op((ctx, input) => {
    const { layout, source } = hubLayout(input);
    if (!layout) return { ok: false, reason: "layout_unavailable" };
    return { ok: true, source, ...deriveMetro(layout) };
  }),
  validate: op((ctx, input) => {
    const { layout, source } = hubLayout(input);
    if (!layout) return { ok: false, reason: "layout_unavailable" };
    return { ok: true, source, ...validateMetro(layout, deriveMetro(layout)) };
  }),
});

reg("crime-heat", "AD-A27", "cf.play.crimeHeat", {
  // Entity is always the authenticated user: a client cannot heat
  // someone else. Amount caller-supplied (no crime-weight table
  // invented; tuning-pending), substrate is authority-heat.
  event: op((ctx, input) => crimeHeatEvent({
    worldId: ctx.worldId ?? "concordia-hub", entityId: ctx.userId,
    amount: input.amount, now: nowOf(ctx, input),
    wantedLevel: Number.isFinite(input.wantedLevel) ? input.wantedLevel : 0,
    standingScore: Number.isFinite(input.standingScore)
      ? input.standingScore : null,
    factionId: typeof input.factionId === "string" ? input.factionId : null })),
  state: op((ctx, input) => ({ ok: true, ...crimeHeatState({
    worldId: ctx.worldId ?? "concordia-hub", entityId: ctx.userId,
    now: nowOf(ctx, input),
    wantedLevel: Number.isFinite(input.wantedLevel) ? input.wantedLevel : 0 }) })),
  clear: op((ctx) => {
    clearCrimeHeat({ worldId: ctx.worldId ?? "concordia-hub",
      entityId: ctx.userId });
    return { ok: true, cleared: true, entity: "authenticated user" };
  }),
});
