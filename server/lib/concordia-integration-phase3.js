// server/lib/concordia-integration-phase3.js
//
// Concordia integration Phase 3 (B10 adventure + B11/B12 lands, boss,
// dungeon-adjacent, mounts + B13 lands/main-arc-adjacent + B14 chains,
// guild, stream, minigames, vehicles, WorldLaw): explicit adapters
// registering every Phase-3 wire module with the shared concordia:system
// consumer (concordia-system-consumer.js). Each operation executes real
// module behaviour on validated input; stateful stores (branch records,
// wagon/horse, horde run, Tide encounter) live in ctx.state (per
// system/user/world, forgotten on disconnect — persistence remains
// caller-side where the module says so).
// Flags verified against unity-bridge CONCORDIA_HELLO_FLAGS + module
// headers + ConcordiaFlags constants (inventory corrections:
// attend-event cf.quest.attendEvent. -> cf.quest.attendEvent,
// horde-extraction cf.play.hordeExtraction. -> cf.play.hordeExtraction;
// every other Phase-3 flag matched all three sources verbatim, all
// default OFF — only cf.anim.locomotionPolish + cf.net.livingHub are
// true platform-wide and neither is a Phase-3 system).
// Library-by-design rows are NOT registered: concordia-creature-rig-
// audit (AN-06, editor retarget audit), concordia-prim-replacement
// (AR-14, editor art-pass plan), concordia-legacy-ring-retirement
// (WF-13, editor/world migration plan, deletions 0), concordia-music-
// sourcing (AU-01, Q20 sourcing registry, downloads 0),
// concordia-rating-self-assessment (MA-09, ship/rating review report,
// no rating claimed), concordia-vehicle-mesh-pipeline (SY-06, asset
// import manifest; meshes missing honest-empty, surfaced through
// ground-vehicles meshMissing) — tools/reports/plans with no runtime
// player path; future consumers named in the integration inventory.
// Content defaults are the real authored files (content/quests,
// content/world/*, CP-01 settlements specs, ASSET_MANIFEST, Mixamo
// metadata manifests); caller-supplied real rows override and are
// labelled caller-supplied. Absent content stays honest-empty with the
// missing source named: CP-03 Grok slices NOT FOUND, Sundering/Dawn
// bestiary sources absent (Dawn=superhero canon discrepancy named, not
// merged), ambient audio beds missing (Footsteps only), vehicle meshes
// missing, Meshy blocked_pending placed 0 / tradeable 0, road
// disconnects reported per land, hub->Sere bridge unauthored, Tide
// Colossus home land Q14 unassigned. Nothing here invents content,
// counts, viewer numbers, entry fees, prices, or speeds.
// Money off / CC record-only (consumer guard + per-module refusals):
// black-market and exchange never move CC (ccMoved 0); licence gate
// enforced — blocked_pending / in_game_only (raw Mixamo) / unknown
// never tradeable or placeable, including on the black market.
// WorldLaw Q12a mechanics stay OFF: flagOn is forced false here, so
// worldlaw ops describe/assess as data only, never enforce. Gore
// default off (throwables effect record gore:false; no gore op here).
// Identity is forced from ctx.userId (branch decider session, pack-
// horse leader, projectile shooter, Tide hit attacker, exchange
// seller, guild access user, minigame player stamp); payload identity
// fields are never trusted. Client assertions of SERVER truth are not
// forwarded: attend presence serverKnown, stealth detection state,
// craft-event source, horde wave-clear serverEvent, black-market
// senderKind, and Sere waystone attunement are stripped/forced to the
// unprivileged value, so those gates refuse by name until a server
// presence/detection/event/actor substrate feeds the dispatch ctx
// (named remainder, not a silent pass). Caller data rows (listings,
// claims, membership, stream records, completed-id sets) are accepted
// only as labelled caller-supplied rows; the server caller must source
// them from their substrates.
// Substrate imports beyond the 55 wire modules: world-terrain
// sampleRenderedHeight (nav/water height samples, the modules' stated
// production source), world-clock getWorldPhase (living-loop clock
// stage), concordia-hub-towns deriveTowns (guild-hall anchors, B8
// derivation), concordia-containers createContainer (wagon/horse cargo
// counterpart container). This file must not import unity-bridge/
// domains/gateway (circular); gateway+domain import the index.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerConcordiaSystem } from "./concordia-system-consumer.js";
import { sampleRenderedHeight } from "./world-terrain.js";
import { getWorldPhase } from "./world-clock.js";
import { deriveTowns } from "./concordia-hub-towns.js";
import { createContainer } from "./concordia-containers.js";
// B10 adventure
import { ambientDensity } from "./concordia-ambient-density.js";
import { authoredAttendObjectives, validateAttendance } from "./concordia-attend-event.js";
import { ruinsHubBestiary } from "./concordia-bestiary-ruins-hub.js";
import { tunyaBestiary, sunderingBestiary } from "./concordia-bestiary-sundering-tunya.js";
import { recordBranchDecision, authoredClues, validatePerceiveClue } from "./concordia-branch-clue.js";
import { validateCreatorState, composeHud } from "./concordia-character-creator.js";
import { authoredCraftObjectives, progressFromEvents } from "./concordia-craft-objectives.js";
import { resolveLocomotion, locomotionCoverage } from "./concordia-creature-locomotion.js";
import { compileCreatures, buildSpawnTables } from "./concordia-creatures-compile.js";
import { compileDialogueTrees } from "./concordia-dialogue-trees.js";
import { classifyUndead, buildHeroArchetypes } from "./concordia-hero-archetypes.js";
import { buildStoryRegistry } from "./concordia-hub-stories.js";
import { runLivingTick, LIVING_STAGES, LIVING_BUDGETS } from "./concordia-living-loop.js";
import { buildMeshyPlacementTable } from "./concordia-meshy-placement.js";
import { authoredStealthObjectives, validateStealthReport } from "./concordia-stealth-objective.js";
// B11 lands/world
import { compileActivityDensity } from "./concordia-activity-density.js";
import { validateQuestRow, importGrokQuests, classifyAuthoredQuests } from "./concordia-grok-quest-import.js";
import { hlodTier, buildHlodCatalog, hlodBakePlan } from "./concordia-hlod-impostor.js";
import { buildNavTileGraph, navPath } from "./concordia-nav-tiles.js";
import { assignRoomProps } from "./concordia-room-props.js";
import { buildScatter } from "./concordia-scatter-instancing.js";
import { streetGrid } from "./concordia-street-grid.js";
import { sunderingSettlements } from "./concordia-sundering-settlements.js";
import { deriveWater, inSwimVolume } from "./concordia-water-coasts.js";
// B12 lands/boss-adjacent/mounts
import { dawnFrontierBestiary } from "./concordia-bestiary-dawn-frontier.js";
import { validateThrowableDesign, throwGate, throwProjectile, blastEffect } from "./concordia-creative-throwables.js";
import { crimeSettlements } from "./concordia-crime-settlements.js";
import { gridSettlements } from "./concordia-grid-settlements.js";
import { createWagon, hitchEvent, wagonStep, wagonCargo, wagonRoute } from "./concordia-hitched-wagon.js";
import { createRun, tickRun, recordWaveClear, extractRun } from "./concordia-horde-extraction.js";
import { createPackHorse, leadEvent, followStep, loadCargo, unloadCargo } from "./concordia-pack-horse.js";
import { tunyaSettlements } from "./concordia-tunya-settlements.js";
// B13 lands / main-arc-adjacent
import { crucibleSereBestiary } from "./concordia-bestiary-crucible-sere.js";
import { capitalInteriorsPart2, sevenSpokesInn } from "./concordia-capital-interiors-part2.js";
import { settlements as crucibleSettlements } from "./concordia-crucible-settlements.js";
import { settlements as dawnSettlements, DAWN_CANON } from "./concordia-dawn-settlements.js";
import { factionWarsVisible } from "./concordia-faction-wars-visible.js";
import { settlements as frontierSettlements } from "./concordia-frontier-settlements.js";
import { regionalRoadsReport } from "./concordia-regional-roads-b.js";
import { settlements as sereSettlements, sereEntryCheck, SERE_CANON } from "./concordia-sere-settlements.js";
import { tideLandAssignment, createTideEncounter, tidePresenter, applyTideHit } from "./concordia-tide-colossus.js";
import { wildernessPoisByLand } from "./concordia-wilderness-pois-b.js";
// B14 chains / guild / stream / minigames / vehicles / WorldLaw
import { ambientForLand, ambientModulation, ambientPerLand } from "./concordia-ambient-audio-per-land.js";
import { blackMarketQuote } from "./concordia-black-market-crime.js";
import { streamScreenDescriptor, cityStreamScreens } from "./concordia-city-stream-screens.js";
import { exchangeListing, exchangeListings } from "./concordia-concord-exchange.js";
import { groundVehicleState, validateVehicleMove } from "./concordia-ground-vehicles.js";
import { guildHallRecord, guildHallAccess, guildHalls } from "./concordia-guild-halls.js";
import { jobRegistry, occupationState } from "./concordia-jobs-occupations.js";
import { crimeGridChains } from "./concordia-land-chains-crime-grid.js";
import { crucibleTunyaSereChains } from "./concordia-land-chains-crucible-tunya-sere.js";
import { sunderingDawnChains } from "./concordia-land-chains-sundering-dawn.js";
import { minigameRegistry, scoreMinigame } from "./concordia-minigames.js";
import { mountsForLand, mountsPerLand } from "./concordia-mounts-per-land.js";
import { worldLawForLand, worldLawAssess } from "./concordia-worldlaw-mechanics.js";

const bad = (field) => ({ ok: false, reason: "invalid_input", field });
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isArr = (v) => Array.isArray(v);
const strArr = (v) => isArr(v) && v.every((x) => typeof x === "string");
const nowOf = (ctx, input) => (Number.isFinite(input.nowMs) ? input.nowMs : ctx.now);
function stateful(ctx, key, factory) {
  if (!ctx.state.has(key)) ctx.state.set(key, factory());
  return ctx.state.get(key);
}
function reg(id, ticket, flag, operations) {
  registerConcordiaSystem({ id, ticket, flag, phase: 3, operations });
}
const op = (run) => ({ run });
// Module results without an ok field are successful derivations; add
// ok:true plus provenance extras. Module ok:false refusals pass through
// untouched (extras still merged for source labelling).
function wrap(result, extra = {}) {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return "ok" in result ? { ...result, ...extra }
      : { ok: true, ...result, ...extra };
  }
  return { ok: true, result, ...extra };
}
const limitOf = (input, dflt, max) => {
  const n = Number.isInteger(input.limit) ? input.limit : dflt;
  return Math.min(max, Math.max(0, n));
};
const sampleOf = (rows, limit) => ({
  rows: rows.slice(0, limit), total: rows.length,
  truncated: rows.length > limit,
  truncationNote: rows.length > limit
    ? `sample of ${limit} of ${rows.length}; counts cover the full set`
    : null,
});

// ---- real content loaders (lazy, cached; missing file = null) --------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cache = new Map();
function readJson(rel) {
  if (!cache.has(rel)) {
    try { cache.set(rel, JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"))); }
    catch { cache.set(rel, null); }
  }
  return cache.get(rel);
}
function listJson(relDir) {
  const key = `dir:${relDir}`;
  if (!cache.has(key)) {
    try {
      cache.set(key, fs.readdirSync(path.join(ROOT, relDir))
        .filter((f) => f.endsWith(".json")).sort()
        .map((f) => `${relDir}/${f}`));
    } catch { cache.set(key, []); }
  }
  return cache.get(key);
}
const rowsOf = (rel) => {
  const v = readJson(rel);
  return isArr(v) ? v : null;
};
// Settlement-spec lands (CP-01) and content/world dirs.
const SPEC_LANDS = ["concord-link-frontier", "crime", "cyber", "fantasy",
  "lattice-crucible", "sere", "sovereign-ruins", "superhero", "tunya"];
const WORLD_LANDS = ["concord-link-frontier", "concordia-hub", "crime",
  "cyber", "fantasy", "lattice-crucible", "sere", "sovereign-ruins",
  "superhero", "tunya"];
const SUBWORLD_QUEST_LANDS = ["concord-link-frontier", "crime", "cyber",
  "fantasy", "lattice-crucible", "sovereign-ruins", "superhero"];

function questFiles() {
  if (!cache.has("questFiles")) {
    const files = [];
    const add = (rel) => {
      const quests = rowsOf(rel);
      if (quests) files.push({ path: rel, quests });
    };
    for (const rel of listJson("content/quests")) add(rel);
    for (const land of SUBWORLD_QUEST_LANDS)
      {for (const rel of listJson(`content/quests/sub-worlds/${land}`)) add(rel);}
    for (const rel of listJson("content/world/tunya/quests")) add(rel);
    for (const rel of listJson("content/world/sere/quests")) add(rel);
    cache.set("questFiles", files);
  }
  return cache.get("questFiles");
}
const allQuests = () => questFiles().flatMap((f) => f.quests);
const rootQuests = () => questFiles()
  .filter((f) => f.path.split("/").length === 3).flatMap((f) => f.quests);
const subWorldQuests = (land) => questFiles()
  .filter((f) => f.path.startsWith(`content/quests/sub-worlds/${land}/`))
  .flatMap((f) => f.quests);
const landDirQuests = (land) => questFiles()
  .filter((f) => f.path.startsWith(`content/world/${land}/quests/`))
  .flatMap((f) => f.quests);
function questOf(input, defaultId) {
  if (isObj(input.quest) && input.quest.id)
    {return { quest: input.quest, source: "caller-supplied quest row" };}
  const id = typeof input.questId === "string" ? input.questId : defaultId;
  const quest = allQuests().find((q) => q.id === id) ?? null;
  return { quest, source: quest ? `authored quest ${id} (content)` : null, id };
}
const noQuest = (id) => ({ ok: false, reason: "quest-not-authored",
  questId: id ?? null,
  note: "no authored quest with that id in content; none invented" });

const npcsFor = (land) => rowsOf(`content/world/${land}/npcs.json`);
const creaturesFor = (land) => rowsOf(`content/world/${land}/creatures.json`);
const allCreatures = () => WORLD_LANDS.flatMap((land) => creaturesFor(land) ?? []);
const settlementsDoc = (land) => readJson(
  `apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World/${land}/settlements.json`);
const specsFor = (land) => {
  const doc = settlementsDoc(land);
  return isArr(doc?.settlements) ? doc.settlements : null;
};
const landDocs = (lands = SPEC_LANDS) => lands
  .map((land) => ({ land, settlements: specsFor(land) ?? [] }))
  .filter((d) => d.settlements.length);
const metaFor = (land) => readJson(`content/world/${land}/meta.json`);
const lorePresent = (land) =>
  fs.existsSync(path.join(ROOT, `content/world/${land}/lore.json`));
const manifestRows = () => {
  const doc = readJson(
    "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json");
  return isArr(doc?.rows) ? doc.rows : null;
};
const mixamoRows = (kind) => {
  const doc = readJson(`docs/concordia/mixamo-${kind}-manifest.json`);
  return isArr(doc?.rows) ? doc.rows : null;
};
function lensIdsOf(input) {
  if (strArr(input.lensIds))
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
const discoveredOf = (input) =>
  (input.discoveredIds === undefined || strArr(input.discoveredIds))
    ? (input.discoveredIds ?? []) : null;

// ---- B10 adventure -----------------------------------------------------

reg("ambient-density", "AD-A24", "cf.world.ambientDensity", {
  density: op((ctx, input) => {
    let npcs, source;
    if (isArr(input.npcs)) { npcs = input.npcs; source = "caller-supplied NPC rows"; }
    else {
      const land = typeof input.land === "string" ? input.land : "concordia-hub";
      npcs = npcsFor(land);
      source = `content/world/${land}/npcs.json`;
      if (!npcs) {return { ok: false, reason: "npc-rows-unavailable", land,
        note: `no npcs.json for ${land}; ambient population not invented` };}
    }
    if (input.phase !== undefined && !Number.isFinite(input.phase))
      {return bad("phase");}
    return wrap(ambientDensity({ npcs,
      daySeed: typeof input.daySeed === "string" ? input.daySeed : "day",
      phase: Number.isFinite(input.phase) ? input.phase : 0.5,
      reducedMotion: input.reducedMotion === true
        || input.settings?.reducedMotion === true,
      profileId: typeof input.profileId === "string" ? input.profileId : "Q-Web2" }),
      { source });
  }),
});

reg("attend-event", "AD-A12", "cf.quest.attendEvent", {
  objectives: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "first_day_attend_event");
    if (!quest) return noQuest(id);
    const objectives = authoredAttendObjectives(quest);
    return { ok: true, questId: quest.id, source, objectives,
      count: objectives.length, honestEmpty: objectives.length === 0 };
  }),
  validate: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "first_day_attend_event");
    if (!quest) return noQuest(id);
    if (typeof input.target !== "string" || !input.target) return bad("target");
    // Presence is server truth: a client assertion of serverKnown is
    // stripped, so attendance refuses by name until a server presence
    // substrate feeds the dispatch ctx. RSVP/window rows are labelled
    // caller-supplied and never upgrade presence.
    return wrap(validateAttendance({ quest, target: input.target,
      window: isObj(input.window) ? input.window : null,
      presence: { serverKnown: false,
        zone: typeof input.zone === "string" ? input.zone : null },
      rsvp: input.rsvp === true,
      phase: Number.isFinite(input.phase) ? input.phase : null,
      nowMs: nowOf(ctx, input) }),
      { source, userId: ctx.userId,
        presenceBasis: "no server presence substrate in dispatch ctx; client serverKnown assertions stripped, RSVP never counts" });
  }),
});

reg("bestiary-ruins-hub", "SY-C26", "cf.play.bestiaryRuinsHub", {
  bestiary: op((ctx, input) => {
    const discoveredIds = discoveredOf(input);
    if (!discoveredIds) return bad("discoveredIds");
    const caller = isArr(input.creatureRows);
    const creatureRows = caller ? input.creatureRows
      : [...(creaturesFor("sovereign-ruins") ?? []),
         ...(creaturesFor("concordia-hub") ?? [])];
    return wrap(ruinsHubBestiary({ creatureRows, discoveredIds }),
      { source: caller ? "caller-supplied creature rows"
          : "content/world/{sovereign-ruins,concordia-hub}/creatures.json + biome roster",
        discoveredBasis: "caller-supplied discovered ids; undiscovered entries redacted by module" });
  }),
});

reg("bestiary-sundering-tunya", "SY-C27", "cf.play.bestiarySunderingTunya", {
  tunya: op((ctx, input) => {
    const discoveredIds = discoveredOf(input);
    if (!discoveredIds) return bad("discoveredIds");
    const caller = isObj(input.bestiary);
    const bestiary = caller ? input.bestiary
      : readJson("content/world/tunya/bestiary.json");
    if (!bestiary) {return { ok: false, reason: "tunya-bestiary-unavailable",
      note: "content/world/tunya/bestiary.json unreadable; fauna not invented" };}
    return wrap(tunyaBestiary({ bestiary, discoveredIds }),
      { source: caller ? "caller-supplied bestiary doc"
          : "content/world/tunya/bestiary.json fauna registry + biome roster" });
  }),
  sundering: op(() => wrap(sunderingBestiary(),
    { source: "no sundering content in tree; honest-empty by module" })),
});

reg("branch-clue", "AD-A10", "cf.quest.branchClue", {
  decide: op((ctx, input) => {
    const { quest, source, id } = questOf(input, null);
    if (!quest) return noQuest(id ?? input.questId);
    if (typeof input.choiceId !== "string" || !input.choiceId)
      {return bad("choiceId");}
    // First decision wins per (user, world, quest) session record; a
    // payload existing-record is never trusted over the session store.
    const records = stateful(ctx, "branchRecords", () => new Map());
    const r = recordBranchDecision({ quest, choiceId: input.choiceId,
      existing: records.get(quest.id) ?? null,
      decidedAtMs: nowOf(ctx, input) });
    if (r.ok && !r.idempotent) records.set(quest.id, r.record);
    return wrap(r, { source, userId: ctx.userId,
      recordBasis: "per-session consumer state; persistence caller-side (quest journal/sync authority)" });
  }),
  clues: op((ctx, input) => {
    const { quest, source, id } = questOf(input, null);
    if (!quest) return noQuest(id ?? input.questId);
    const clues = authoredClues(quest);
    return { ok: true, questId: quest.id, source, clues,
      count: clues.length, honestEmpty: clues.length === 0,
      note: "clue ids/unlocks only; authored clue text withheld until perceived" };
  }),
  perceive: op((ctx, input) => {
    const { quest, source, id } = questOf(input, null);
    if (!quest) return noQuest(id ?? input.questId);
    if (typeof input.clueId !== "string" || !input.clueId) return bad("clueId");
    if (input.completedObjectiveIds !== undefined
        && !strArr(input.completedObjectiveIds))
      {return bad("completedObjectiveIds");}
    return wrap(validatePerceiveClue({ quest, clueId: input.clueId,
      completedObjectiveIds: input.completedObjectiveIds ?? [] }),
      { source, userId: ctx.userId,
        completedBasis: "caller-supplied completed-objective set; server caller must source it from the quest journal" });
  }),
});

reg("character-creator", "AU-04", "cf.play.characterCreator", {
  validate: op((ctx, input) => {
    if (!isObj(input.state)) return bad("state");
    let archetypes, source;
    if (isArr(input.archetypes)) {
      archetypes = input.archetypes; source = "caller-supplied archetype rows";
    } else {
      const characters = mixamoRows("characters");
      archetypes = characters
        ? buildHeroArchetypes(characters).heroArchetypes : [];
      source = characters
        ? "CP-09 hero archetypes from docs/concordia/mixamo-characters-manifest.json"
        : "archetype registry unavailable; archetype claims refuse honest";
    }
    return wrap(validateCreatorState(input.state, archetypes),
      { source, archetypeOptions: archetypes.map(
          (a) => (typeof a === "string" ? a : a.archetype)),
        userId: ctx.userId });
  }),
  hud: op((ctx, input) => wrap(composeHud(isObj(input.parts) ? input.parts : {}),
    { partsBasis: "caller-supplied HUD part rows; missing slots named, never faked" })),
});

reg("craft-objectives", "AD-A11", "cf.quest.craftObjectives", {
  objectives: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "kael_torchlight");
    if (!quest) return noQuest(id);
    const objectives = authoredCraftObjectives(quest);
    return { ok: true, questId: quest.id, source, objectives,
      count: objectives.length, honestEmpty: objectives.length === 0 };
  }),
  progress: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "kael_torchlight");
    if (!quest) return noQuest(id);
    if (input.events !== undefined && !isArr(input.events)) return bad("events");
    // Event source is server truth: client events are relabelled
    // client-sourced and refused by the module by name. Progress only
    // moves when a server event feed (craft/cooking/gathering) is
    // wired into the dispatch ctx — named remainder.
    const events = (input.events ?? []).map((ev) =>
      (isObj(ev) ? { ...ev, source: "client" } : ev));
    return wrap(progressFromEvents({ quest, events }),
      { source, userId: ctx.userId,
        eventBasis: "no server craft/cook/gather event feed in dispatch ctx; client-sourced events refused by module, progress not fabricated" });
  }),
});

reg("creature-locomotion", "AN-F20", "cf.anim.creatureLocomotion", {
  resolve: op((ctx, input) => {
    if (typeof input.topology !== "string" || !input.topology)
      {return bad("topology");}
    const caller = isArr(input.clipRows);
    const clipRows = caller ? input.clipRows : mixamoRows("clips");
    if (!clipRows) {return { ok: false, reason: "clip-manifest-unavailable",
      note: "docs/concordia/mixamo-clips-manifest.json unreadable; clips not claimed" };}
    return wrap(resolveLocomotion({ topology: input.topology, clipRows,
      walkMps: Number.isFinite(input.walkMps) ? input.walkMps : null }),
      { source: caller ? "caller-supplied clip rows"
          : "docs/concordia/mixamo-clips-manifest.json (humanoid set; non-humanoid gaps named)" });
  }),
  coverage: op((ctx, input) => {
    if (input.topologies !== undefined && !strArr(input.topologies))
      {return bad("topologies");}
    const callerClips = isArr(input.clipRows);
    const clipRows = callerClips ? input.clipRows : mixamoRows("clips");
    if (!clipRows) return { ok: false, reason: "clip-manifest-unavailable" };
    const topologies = input.topologies
      ?? [...new Set(allCreatures().map((c) => c.topology_hint).filter(Boolean))];
    return wrap(locomotionCoverage(topologies, clipRows),
      { source: input.topologies ? "caller-supplied topologies"
          : "distinct topology_hint values from content/world/*/creatures.json",
        clipSource: callerClips ? "caller-supplied clip rows"
          : "docs/concordia/mixamo-clips-manifest.json" });
  }),
});

reg("creatures-compile", "CP-05", "cf.content.creaturesCompile", {
  compile: op((ctx, input) => {
    const caller = isArr(input.rows);
    const rows = caller ? input.rows : allCreatures();
    return wrap(compileCreatures(rows),
      { source: caller ? "caller-supplied creature rows"
          : "content/world/*/creatures.json (lands without the file contribute no rows; sere/tunya have none)" });
  }),
  spawnTables: op(() => wrap(buildSpawnTables(),
    { source: "BIOME_SPECIES roster via ecosystem/loot-tables speciesForBiome" })),
});

reg("dialogue-trees", "AD-A22", "cf.quest.dialogueTrees", {
  compile: op((ctx, input) => {
    const caller = isArr(input.quests);
    const quests = caller ? input.quests : allQuests();
    const r = compileDialogueTrees(quests);
    const full = input.detail === "full";
    const { nodes, edges, ...rest } = r;
    return wrap(full ? r : rest,
      { source: caller ? "caller-supplied quest rows"
          : "all authored quests (content/quests + sub-worlds + tunya + sere)",
        detailBasis: full ? "full nodes/edges"
          : "summary: counts/broken/orphan/cycles; pass detail:full for nodes/edges" });
  }),
});

reg("hero-archetypes", "CP-09", "cf.content.heroArchetypes", {
  registry: op((ctx, input) => {
    const caller = isArr(input.characters);
    const characters = caller ? input.characters : mixamoRows("characters");
    if (!characters) {return { ok: false, reason: "character-manifest-unavailable",
      note: "docs/concordia/mixamo-characters-manifest.json unreadable; archetypes not invented" };}
    return wrap(buildHeroArchetypes(characters),
      { source: caller ? "caller-supplied character manifest rows"
          : "docs/concordia/mixamo-characters-manifest.json (metadata only; in_game_only preserved, guid null = not imported)" });
  }),
  classify: op((ctx, input) => {
    if (typeof input.name !== "string" || !input.name) return bad("name");
    return wrap(classifyUndead(input.name), { name: input.name });
  }),
});

reg("hub-stories", "AD-A16", "cf.quest.hubStories", {
  registry: op((ctx, input) => {
    const caller = isArr(input.quests);
    return wrap(buildStoryRegistry(caller ? input.quests : rootQuests()),
      { source: caller ? "caller-supplied quest rows"
          : "content/quests/*.json authored root quests; hub attribution only from authored tags/world fields" });
  }),
});

reg("living-loop", "AD-02", "cf.world.livingLoop", {
  tick: op((ctx, input) => {
    if (input.budgets !== undefined && !isObj(input.budgets)) return bad("budgets");
    // Real stage work over real content: clock phase from the world
    // clock, schedules/ambient from AD-A24 over hub NPC rows, events
    // from authored hub festivals, quests from authored root quests.
    // A stage whose content is absent reports processed:null via a
    // thrown named error isolated by the module — never faked counts.
    const outputs = {};
    const hubNpcs = npcsFor("concordia-hub");
    const density = hubNpcs
      ? ambientDensity({ npcs: hubNpcs, phase: getWorldPhase(ctx.now) })
      : null;
    const festivals = readJson("content/world/concordia-hub/festivals.json");
    const stages = {
      clock: () => {
        outputs.clock = { phase: getWorldPhase(ctx.now) };
        return { processed: 1, remaining: 0 };
      },
      schedules: () => {
        if (!density?.ok) throw new Error("hub NPC rows unavailable");
        outputs.schedules = { active: density.counts.active,
          resting: density.counts.resting, unknown: density.counts.unknown };
        return { processed: density.counts.population, remaining: 0 };
      },
      ambient: () => {
        if (!density?.ok) throw new Error("hub NPC rows unavailable");
        outputs.ambient = { animated: density.counts.animated,
          culled: density.counts.culled, cap: density.cap };
        return { processed: density.counts.animated,
          remaining: density.counts.culled };
      },
      events: () => {
        const rows = isArr(festivals?.festivals) ? festivals.festivals : null;
        if (!rows) throw new Error("hub festivals content unavailable");
        outputs.events = { authoredFestivals: rows.length };
        return { processed: rows.length, remaining: 0 };
      },
      quests: () => {
        const rows = rootQuests();
        outputs.quests = { authoredRootQuests: rows.length };
        return { processed: rows.length, remaining: 0 };
      },
    };
    const budgets = { ...LIVING_BUDGETS, ...(input.budgets ?? {}) };
    for (const k of Object.keys(budgets))
      {if (k !== "note" && k !== "tuningPending"
          && !Number.isFinite(budgets[k])) return bad(`budgets.${k}`);}
    const r = runLivingTick({ stages, budgets,
      nowMs: () => Date.now(),
      tick: Number.isInteger(input.tick) ? input.tick : 0 });
    return wrap(r, { stageOutputs: outputs,
      stageBasis: "adapter-wired real derivations (world-clock phase, AD-A24 hub density, authored festivals/quests); budgets tuning-pending proposals" });
  }),
  stages: op(() => ({ ok: true, stages: [...LIVING_STAGES],
    budgets: { ...LIVING_BUDGETS },
    note: "fixed stage order; tick executes the stages over real content" })),
});

reg("meshy-placement", "CP-07", "cf.content.meshyPlacement", {
  table: op((ctx, input) => {
    if (input.rows !== undefined && !isArr(input.rows)) return bad("rows");
    const caller = isArr(input.rows);
    return wrap(buildMeshyPlacementTable(caller ? input.rows : []),
      { source: caller ? "caller-supplied Meshy manifest rows"
          : "no rows supplied; MESHY_MANIFEST is operator-side, not in git — honest-empty table, reconcile counts from module",
        licenceGate: "blocked_pending until Q8; placed 0 and tradeable 0 on every path" });
  }),
});

reg("stealth-objective", "AD-A08", "cf.quest.stealthTraverse", {
  objectives: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "first_cycle_sneak");
    if (!quest) return noQuest(id);
    const objectives = authoredStealthObjectives(quest);
    return { ok: true, questId: quest.id, source, objectives,
      count: objectives.length, honestEmpty: objectives.length === 0 };
  }),
  validate: op((ctx, input) => {
    const { quest, source, id } = questOf(input, "first_cycle_sneak");
    if (!quest) return noQuest(id);
    if (typeof input.target !== "string" || !input.target) return bad("target");
    // Detection state is server truth: client serverState is stripped,
    // so validation refuses detection-unverified until a server
    // detection substrate feeds the dispatch ctx.
    return wrap(validateStealthReport({ quest,
      objectiveId: typeof input.objectiveId === "string" ? input.objectiveId : null,
      target: input.target, serverState: null }),
      { source, userId: ctx.userId,
        detectionBasis: "no server detection substrate in dispatch ctx; client detection claims stripped, never silently passed" });
  }),
});

// ---- B11 lands / world -------------------------------------------------

// Settlement-system adapter shape shared by CP-W13..W20: real CP-01
// specs + authored NPC rows by default, caller rows labelled override.
function settlementOps(land, fn, extra = {}) {
  return {
    settlements: op((ctx, input) => {
      const callerSpecs = isArr(input.specs);
      const specs = callerSpecs ? input.specs : specsFor(land);
      if (!specs) {return { ok: false, reason: "settlement-specs-unavailable",
        land, note: `CP-01 settlements.json for ${land} unreadable; settlements not invented` };}
      const callerNpcs = isArr(input.npcs);
      const npcs = callerNpcs ? input.npcs : (npcsFor(land) ?? []);
      return wrap(fn(specs, npcs, input),
        { source: callerSpecs ? "caller-supplied settlement specs"
            : `CP-01 Resources/Concordia/World/${land}/settlements.json`,
          npcSource: callerNpcs ? "caller-supplied NPC rows"
            : `content/world/${land}/npcs.json (${npcs.length} authored rows)`,
          ...extra });
    }),
  };
}

reg("activity-density", "CP-10", "cf.content.activityDensity", {
  compile: op((ctx, input) => {
    if (input.targets !== undefined && input.targets !== null
        && !isObj(input.targets)) return bad("targets");
    if (isArr(input.lands))
      {return wrap(compileActivityDensity(input.lands,
        { targets: input.targets ?? null }),
        { source: "caller-supplied per-land count rows" });}
    // Real per-land counts from tree sources; a count with no source
    // stays null with the missing source named, never zero-filled.
    const questCount = (land) => SUBWORLD_QUEST_LANDS.includes(land)
      ? subWorldQuests(land).length
      : landDirQuests(land).length || null;
    const lands = SPEC_LANDS.map((land) => {
      const specs = specsFor(land) ?? [];
      const npcs = npcsFor(land);
      const creatures = creaturesFor(land);
      const quests = questCount(land);
      const missingSources = [];
      if (!npcs) missingSources.push(`content/world/${land}/npcs.json absent`);
      if (!creatures) {missingSources.push(
        `content/world/${land}/creatures.json absent (bestiary registry is a separate source, not counted as creature rows)`);}
      if (quests === null) {missingSources.push(
        `no authored quest dir for ${land}`);}
      return { land, settlements: specs.length,
        npcs: npcs ? npcs.length : null, quests,
        creatures: creatures ? creatures.length : null,
        anchors: specs.reduce((n, s) => n + (s.npcAnchors?.length ?? 0), 0),
        territoryRadii: specs.map((s) => s.territoryRadius)
          .filter(Number.isFinite),
        missingSources };
    });
    const hubNpcs = npcsFor("concordia-hub");
    const hubCreatures = creaturesFor("concordia-hub");
    lands.push({ land: "concordia-hub", settlements: null,
      npcs: hubNpcs ? hubNpcs.length : null, quests: null,
      creatures: hubCreatures ? hubCreatures.length : null,
      anchors: null, territoryRadii: null,
      missingSources: [
        "no CP-01 settlement spec for concordia-hub (hub layout is city-layout.json, not settlement specs)",
        "authored root quests carry no world_id; hub quest count unattributed, not guessed"] });
    return wrap(compileActivityDensity(lands,
      { targets: input.targets ?? null }),
      { source: "real tree counts: CP-01 specs + content/world/*/npcs.json + authored quest dirs + creatures.json; null stays null with missing source named" });
  }),
});

reg("grok-quest-import", "CP-04", "cf.content.grokQuestImport", {
  import: op((ctx, input) => {
    if (input.rows !== undefined && !isArr(input.rows)) return bad("rows");
    return wrap(importGrokQuests(input.rows ?? [],
      { sourceLabel: typeof input.sourceLabel === "string"
          ? input.sourceLabel : null }),
      { source: isArr(input.rows) && input.rows.length
          ? "caller-supplied quest rows validated against authored schema"
          : "no rows supplied; CP-03 Grok slices NOT FOUND in tree, import honest-empty" });
  }),
  classify: op(() => {
    const files = questFiles().filter((f) =>
      f.path.startsWith("content/quests/"));
    return wrap(classifyAuthoredQuests(files),
      { source: "content/quests root + sub-worlds authored files (tunya/sere quest dirs are land-chain scope, excluded here and named)" });
  }),
  validate: op((ctx, input) => {
    if (!isObj(input.row)) return bad("row");
    return wrap(validateQuestRow(input.row),
      { rowId: input.row.id ?? null });
  }),
});

reg("hlod-impostor", "WF-06", "cf.world.hlodImpostor", {
  catalog: op((ctx, input) => {
    const caller = isArr(input.rows);
    let rows = caller ? input.rows : manifestRows();
    if (!rows) {return { ok: false, reason: "asset-manifest-unavailable",
      note: "ASSET_MANIFEST.json unreadable; catalog not invented" };}
    const filters = [];
    if (typeof input.family === "string") {
      rows = rows.filter((r) => r.family === input.family);
      filters.push(`family=${input.family}`);
    }
    if (typeof input.licenseClass === "string") {
      rows = rows.filter((r) => r.license_class === input.licenseClass);
      filters.push(`license_class=${input.licenseClass}`);
    }
    const r = buildHlodCatalog(rows);
    const limit = limitOf(input, 25, 500);
    return { ok: true, counts: r.counts, byTier: r.byTier, bake: r.bake,
      catalogSample: sampleOf(r.catalog, limit),
      excludedSample: sampleOf(r.excluded, limit),
      source: caller ? "caller-supplied manifest rows"
        : "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json rows",
      filters: filters.length ? filters : ["none (full manifest)"],
      licenceGate: "blocked_pending rows excluded from catalog/bake and counted; classification never upgrades licence" };
  }),
  tier: op((ctx, input) => {
    if (!isObj(input.row)) return bad("row");
    return wrap(hlodTier(input.row),
      { rowBasis: "caller-supplied manifest row" });
  }),
  bakePlan: op((ctx, input) => {
    const caller = isArr(input.rows);
    const rows = caller ? input.rows : manifestRows();
    if (!rows) return { ok: false, reason: "asset-manifest-unavailable" };
    return wrap(hlodBakePlan(buildHlodCatalog(rows),
      { land: typeof input.land === "string" ? input.land : null }),
      { source: caller ? "caller-supplied manifest rows"
          : "ASSET_MANIFEST.json rows; dry-run plan only, executes nothing" });
  }),
});

reg("nav-tiles", "WF-08", "cf.world.navTiles", {
  graph: op((ctx, input) => {
    const sideM = input.sideM === undefined ? 2000 : input.sideM;
    const samples = input.samplesPerTileSide === undefined
      ? 9 : input.samplesPerTileSide;
    if (!Number.isFinite(sideM) || sideM < 512 || sideM > 4000)
      {return bad("sideM (512..4000)");}
    if (!Number.isInteger(samples) || samples < 3 || samples > 17)
      {return bad("samplesPerTileSide (3..17)");}
    return wrap(buildNavTileGraph({ sideM,
      heightAt: sampleRenderedHeight, samplesPerTileSide: samples }),
      { heightSource: "world-terrain sampleRenderedHeight (production height source); tile graph only, baked:false, editor bake proof-blocked-editor" });
  }),
  path: op((ctx, input) => {
    if (typeof input.fromId !== "string" || typeof input.toId !== "string")
      {return bad("fromId/toId");}
    const sideM = input.sideM === undefined ? 2000 : input.sideM;
    if (!Number.isFinite(sideM) || sideM < 512 || sideM > 4000)
      {return bad("sideM (512..4000)");}
    const graph = buildNavTileGraph({ sideM,
      heightAt: sampleRenderedHeight });
    return wrap(navPath(graph, input.fromId, input.toId),
      { graphCounts: graph.counts,
        heightSource: "world-terrain sampleRenderedHeight; tile-graph path validation only, not a baked NavMesh" });
  }),
});

reg("room-props", "CP-INT-02", "cf.content.roomProps", {
  assign: op((ctx, input) => {
    if (!isObj(input.layout) || !isArr(input.layout.rooms))
      {return bad("layout.rooms");}
    const caller = isArr(input.manifestRows);
    const rows = caller ? input.manifestRows
      : (manifestRows() ?? []).filter((r) => r.family === "hubkit");
    if (!caller && !rows.length)
      {return { ok: false, reason: "hubkit-manifest-unavailable",
        note: "no hubkit rows in ASSET_MANIFEST; props not invented" };}
    return wrap(assignRoomProps(input.layout, rows),
      { source: caller ? "caller-supplied manifest rows"
          : "ASSET_MANIFEST.json family=hubkit rows via CP-08 classification",
        layoutBasis: "caller-supplied CP-INT-01 layout rooms; assignment data only, not a placed scene; blocked_pending excluded and counted" });
  }),
});

reg("scatter-instancing", "WF-07", "cf.world.scatterInstancing", {
  scatter: op((ctx, input) => {
    const per = input.instancesPerFloraRow === undefined
      ? 16 : input.instancesPerFloraRow;
    if (!Number.isInteger(per) || per < 1 || per > 64)
      {return bad("instancesPerFloraRow (1..64)");}
    const caller = isArr(input.organicRows);
    const rows = caller ? input.organicRows
      : (manifestRows() ?? []).filter((r) => r.family === "models/organic");
    if (!caller && !rows.length)
      {return { ok: false, reason: "organic-manifest-unavailable",
        note: "no models/organic rows in ASSET_MANIFEST; scatter not invented" };}
    const r = buildScatter(rows, { instancesPerFloraRow: per });
    const { buffer, instances, ...rest } = r;
    return { ok: true, ...rest,
      instancesSample: sampleOf(instances, limitOf(input, 25, 500)),
      bufferBasis: `packed Float32Array produced headless (${r.counts.bufferBytes} bytes, stride ${r.layout.strideBytes}); buffer itself not sent over the wire, GPU upload proof-blocked-editor`,
      source: caller ? "caller-supplied organic placement rows"
        : "ASSET_MANIFEST.json family=models/organic rows via CP-06 placement table; creature/blocked rows reasoned out and counted" };
  }),
});

reg("street-grid", "WF-W23", "cf.world.streetGrid", {
  grid: op((ctx, input) => {
    const spacingUnits = input.spacingUnits === undefined
      ? 5 : input.spacingUnits;
    if (!Number.isFinite(spacingUnits) || spacingUnits <= 0)
      {return bad("spacingUnits");}
    let spec, source;
    if (isObj(input.spec)) {
      spec = input.spec; source = "caller-supplied settlement spec";
    } else {
      const land = typeof input.land === "string" ? input.land : "fantasy";
      const specs = specsFor(land);
      if (!specs?.length) {return { ok: false,
        reason: "settlement-specs-unavailable", land,
        note: "no CP-01 specs for that land; grid centre not invented" };}
      spec = (typeof input.countryId === "string"
        ? specs.find((s) => s.countryId === input.countryId) : specs[0])
        ?? null;
      if (!spec) {return { ok: false, reason: "settlement-not-in-specs",
        land, countryId: input.countryId,
        knownCountryIds: specs.map((s) => s.countryId) };}
      source = `CP-01 ${land} settlements.json spec ${spec.countryId}`;
    }
    // Bound graph size before generating: nodes ~ pi*(r/spacing)^2.
    if (Number.isFinite(spec.territoryRadius)
        && Math.PI * (spec.territoryRadius / spacingUnits) ** 2 > 10000)
      {return bad("spacingUnits (grid would exceed 10000 nodes)");}
    return wrap(streetGrid(spec, { spacingUnits }), { source });
  }),
});

reg("sundering-settlements", "CP-W13", "cf.content.sunderingSettlements",
  settlementOps("fantasy", (specs, npcs, input) => {
    const callerCreatures = isArr(input.creatures);
    const creatures = callerCreatures ? input.creatures
      : (creaturesFor("fantasy") ?? []);
    const r = sunderingSettlements(specs, npcs, creatures);
    return { ...r,
      creatureSource: callerCreatures ? "caller-supplied creature rows"
        : "content/world/fantasy/creatures.json authored rows; sundering-keyed sources absent honest-empty" };
  }, { canonNote: "The Sundering = fantasy land folder (kingdom snapshot); no content/world/sundering directory exists" }));

reg("water-coasts", "WF-11", "cf.world.waterCoasts", {
  derive: op((ctx, input) => {
    if (!Number.isFinite(input.waterLevelM))
      {return { ok: false, reason: "water-level-required",
        note: "waterLevelM is a caller-supplied labelled estimate; no canon sea/river level in the height source, none invented" };}
    const sideM = input.sideM === undefined ? 2000 : input.sideM;
    const stepM = input.stepM === undefined ? 100 : input.stepM;
    if (!Number.isFinite(sideM) || sideM < 100 || sideM > 4000)
      {return bad("sideM (100..4000)");}
    if (!Number.isFinite(stepM) || stepM < 25 || sideM / stepM > 160)
      {return bad("stepM (>=25, grid <=161x161)");}
    const r = deriveWater({ heightAt: sampleRenderedHeight,
      sideM, stepM, waterLevelM: input.waterLevelM });
    if (!r.ok) return r;
    const { coast, flow, ...rest } = r;
    const limit = limitOf(input, 25, 500);
    return { ...rest, coastSample: sampleOf(coast, limit),
      flowSample: sampleOf(flow, limit),
      heightSource: "world-terrain sampleRenderedHeight (metres above river level); water level caller estimate, editor look proof-blocked-editor" };
  }),
  swim: op((ctx, input) => {
    if (![input.x, input.y, input.z].every(Number.isFinite))
      {return bad("x/y/z");}
    if (!Number.isFinite(input.waterLevelM))
      {return { ok: false, reason: "water-level-required",
        note: "caller-supplied labelled estimate required; none invented" };}
    const sideM = input.sideM === undefined ? 2000 : input.sideM;
    const stepM = input.stepM === undefined ? 100 : input.stepM;
    if (!Number.isFinite(sideM) || sideM < 100 || sideM > 4000
        || !Number.isFinite(stepM) || stepM < 25 || sideM / stepM > 160)
      {return bad("sideM/stepM");}
    const r = deriveWater({ heightAt: sampleRenderedHeight,
      sideM, stepM, waterLevelM: input.waterLevelM });
    if (!r.ok) return r;
    return { ok: true, inSwimVolume: inSwimVolume(r.swimVolumes,
        input.x, input.y, input.z),
      point: { x: input.x, y: input.y, z: input.z },
      swimVolumes: r.swimVolumes, counts: r.counts,
      basis: "derived swim-volume descriptors from height samples; point is caller-supplied, position not server-verified here" };
  }),
});

// ---- B12 lands / boss-adjacent / mounts --------------------------------

reg("bestiary-dawn-frontier", "SY-C29", "cf.play.bestiaryDawnFrontier", {
  bestiary: op((ctx, input) => {
    const discoveredIds = discoveredOf(input);
    if (!discoveredIds) return bad("discoveredIds");
    const callerFrontier = isArr(input.frontierRows);
    const callerDawn = isArr(input.dawnRows);
    return wrap(dawnFrontierBestiary({
      frontierRows: callerFrontier ? input.frontierRows
        : (creaturesFor("concord-link-frontier") ?? []),
      dawnRows: callerDawn ? input.dawnRows : [],
      discoveredIds }),
      { source: callerFrontier ? "caller-supplied frontier rows"
          : "content/world/concord-link-frontier/creatures.json; dawn rows absent honest-empty",
        canonNote: "B13 CP-W18 corrects Dawn = superhero land; this module's dawn-keyed sources (content/world/dawn) remain absent, so superhero creature rows are NOT silently fed as dawn rows — discrepancy named, not merged" });
  }),
});

reg("creative-throwables", "SY-04", "cf.creative.throwables", {
  validate: op((ctx, input) => {
    if (!isObj(input.design)) return bad("design");
    return wrap(validateThrowableDesign(input.design),
      { designBasis: "caller-supplied Creative design record; label + licence enforced, engineering verdict claims refused" });
  }),
  gate: op((ctx, input) => {
    if (!isObj(input.design)) return bad("design");
    return wrap(throwGate({ design: input.design,
      mode: typeof input.mode === "string" ? input.mode : null,
      field: isObj(input.field) ? input.field : null,
      flowerLaw: isObj(input.flowerLaw) ? input.flowerLaw : null,
      inArena: input.inArena === true,
      inHubSafeZone: input.inHubSafeZone === true }),
      { gateBasis: "mode/field/flowerLaw/safe-zone are caller-asserted context rows; Creative label + licence + Court refusal enforced by module; gore always off" });
  }),
  throw: op((ctx, input) => {
    if (!isObj(input.design) || !isObj(input.launch))
      {return bad("design/launch");}
    const gate = throwGate({ design: input.design,
      mode: typeof input.mode === "string" ? input.mode : null,
      field: isObj(input.field) ? input.field : null,
      flowerLaw: isObj(input.flowerLaw) ? input.flowerLaw : null,
      inArena: input.inArena === true,
      inHubSafeZone: input.inHubSafeZone === true });
    if (!gate.ok) return wrap(gate, { shooterId: ctx.userId });
    // Shooter is the authenticated user; payload shooterId never trusted.
    return wrap(throwProjectile(gate, { ...input.launch,
      shooterId: ctx.userId, nowMs: nowOf(ctx, input) }),
      { shooterId: ctx.userId,
        launchBasis: "caller launch vector; shooter forced from ctx, projectile sim is the SY-C25 server model" });
  }),
  blast: op((ctx, input) => wrap(blastEffect({
    centre: isObj(input.centre) ? input.centre : null,
    radiusM: input.radiusM, maxEffect: input.maxEffect,
    targets: isArr(input.targets) ? input.targets : [] }),
    { blastBasis: "caller radius/maxEffect/target rows, tuning-pending; abstract game effect only, gore off" })),
});

reg("crime-settlements", "CP-W15", "cf.content.crimeSettlements",
  settlementOps("crime", (specs, npcs) => crimeSettlements(specs, npcs)));
reg("grid-settlements", "CP-W16", "cf.content.gridSettlements",
  settlementOps("cyber", (specs, npcs) => gridSettlements(specs, npcs),
    { canonNote: "The Grid = cyber land (meta world_name)" }));
reg("tunya-settlements", "CP-W14", "cf.content.tunyaSettlements",
  settlementOps("tunya", (specs, npcs) => tunyaSettlements(specs, npcs)));

// Cargo counterpart container from caller inventory rows (labelled);
// capacity is caller-supplied because no canon capacity exists.
function otherContainer(ctx, input, fallbackId) {
  const rows = isArr(input.otherRows) ? input.otherRows : [];
  const capacity = Number.isInteger(input.otherCapacity)
    ? input.otherCapacity : Math.max(rows.length, 1);
  return createContainer({ id: `${fallbackId}:counterpart:${ctx.userId}`,
    capacity, rows });
}
const cargoBasis = "counterpart container built from caller-supplied inventory rows (item_id/quantity); transfer atomic in module, session cargo persists in ctx.state";

reg("hitched-wagon", "SY-W34", "cf.world.hitchedWagon", {
  create: op((ctx, input) => {
    const r = createWagon({
      id: typeof input.id === "string" && input.id
        ? input.id : `wagon:${ctx.userId}`,
      position: isObj(input.position) ? input.position : null,
      cargoCapacity: input.cargoCapacity,
      cargoRows: isArr(input.cargoRows) ? input.cargoRows : [] });
    if (!r.ok) return r;
    ctx.state.set("wagon", r.wagon);
    return { ok: true, wagon: { id: r.wagon.id, status: r.wagon.status,
        position: r.wagon.position, horseId: r.wagon.horseId,
        render: r.wagon.render },
      ownerId: ctx.userId,
      stateBasis: "per-session consumer state; persistence caller-side" };
  }),
  hitch: op((ctx, input) => {
    const wagon = ctx.state.get("wagon");
    if (!wagon) {return { ok: false, reason: "no-wagon-in-session",
      note: "create a wagon first; session state is per user/world" };}
    const event = typeof input.event === "string" ? input.event : "hitch";
    return wrap(hitchEvent(wagon, event,
      { horse: isObj(input.horse) ? input.horse : null }),
      { horseBasis: "caller-supplied SY-W33 horse state row (status read, not assumed); server caller must source it from the pack-horse system" });
  }),
  step: op((ctx, input) => {
    const wagon = ctx.state.get("wagon");
    if (!wagon) return { ok: false, reason: "no-wagon-in-session" };
    return wrap(wagonStep(wagon, {
      horseFrom: isObj(input.horseFrom) ? input.horseFrom : null,
      horseTo: isObj(input.horseTo) ? input.horseTo : null,
      hitchLengthM: input.hitchLengthM }),
      { transformBasis: "caller horse transforms + caller hitch length (tuning-pending, no canon wagon geometry)" });
  }),
  cargo: op((ctx, input) => {
    const wagon = ctx.state.get("wagon");
    if (!wagon) return { ok: false, reason: "no-wagon-in-session" };
    if (typeof input.itemId !== "string" || !input.itemId)
      {return bad("itemId");}
    const other = otherContainer(ctx, input, wagon.id);
    if (!other.ok) return wrap(other, { cargoBasis });
    return wrap(wagonCargo(wagon, other.container, {
      itemId: input.itemId,
      quantity: Number.isInteger(input.quantity) ? input.quantity : 1,
      direction: input.direction === "unload" ? "unload" : "load" }),
      { cargoBasis });
  }),
  route: op((ctx, input) => {
    if (typeof input.fromId !== "string" || typeof input.toId !== "string")
      {return bad("fromId/toId");}
    const caller = isArr(input.specs);
    const land = typeof input.land === "string" ? input.land : "fantasy";
    const specs = caller ? input.specs : specsFor(land);
    if (!specs) {return { ok: false, reason: "settlement-specs-unavailable",
      land, note: "no CP-01 specs for that land; no road invented" };}
    return wrap(wagonRoute(specs, input.fromId, input.toId),
      { source: caller ? "caller-supplied settlement specs"
          : `CP-01 ${land} neighbourRoads declared edges only; disconnected pairs honest-unreachable` });
  }),
});

reg("horde-extraction", "AD-A30", "cf.play.hordeExtraction", {
  create: op((ctx, input) => {
    const r = createRun({ durationMs: input.durationMs,
      extractionZone: isObj(input.extractionZone)
        ? input.extractionZone : null,
      nowMs: nowOf(ctx, input) });
    if (!r.ok) return r;
    ctx.state.set("run", r.run);
    return { ok: true, run: { ...r.run }, userId: ctx.userId,
      runBasis: "caller duration/zone (no canon run length/zone in tree, none invented); per-session state" };
  }),
  tick: op((ctx, input) => {
    const run = ctx.state.get("run");
    if (!run) return { ok: false, reason: "no-run-in-session" };
    return wrap(tickRun(run, nowOf(ctx, input)), { userId: ctx.userId });
  }),
  waveClear: op((ctx) => {
    const run = ctx.state.get("run");
    if (!run) return { ok: false, reason: "no-run-in-session" };
    // Wave clears are server events: a client serverEvent assertion is
    // never forwarded, so this refuses by name until a server event
    // substrate feeds the dispatch ctx.
    return wrap(recordWaveClear(run, { serverEvent: false }),
      { userId: ctx.userId,
        eventBasis: "no server wave-event feed in dispatch ctx; client claims refused by module" });
  }),
  extract: op((ctx, input) => {
    const run = ctx.state.get("run");
    if (!run) return { ok: false, reason: "no-run-in-session" };
    return wrap(extractRun(run, {
      position: isObj(input.position) ? input.position : null,
      nowMs: nowOf(ctx, input),
      rewardOrigin: typeof input.rewardOrigin === "string"
        ? input.rewardOrigin : "gameplay",
      rewardSparks: Number.isInteger(input.rewardSparks)
        ? input.rewardSparks : null }),
      { userId: ctx.userId,
        positionBasis: "caller-supplied position, not server-verified here (movement authority is separate); reward is a Sparks intent only, sparksMoved 0, ccMoved 0, CC provenance refused record-only" });
  }),
});

reg("pack-horse", "SY-W33", "cf.world.packHorse", {
  create: op((ctx, input) => {
    const r = createPackHorse({
      id: typeof input.id === "string" && input.id
        ? input.id : `horse:${ctx.userId}`,
      position: isObj(input.position) ? input.position : null,
      cargoCapacity: input.cargoCapacity,
      cargoRows: isArr(input.cargoRows) ? input.cargoRows : [] });
    if (!r.ok) return r;
    ctx.state.set("horse", r.horse);
    return { ok: true, horse: { id: r.horse.id, status: r.horse.status,
        position: r.horse.position, leaderId: r.horse.leaderId,
        mountDep: r.horse.mountDep },
      stateBasis: "per-session consumer state; SY-W32 rideable mount is editor/runner dep, not claimed" };
  }),
  lead: op((ctx, input) => {
    const horse = ctx.state.get("horse");
    if (!horse) return { ok: false, reason: "no-horse-in-session" };
    if (typeof input.event !== "string" || !input.event) return bad("event");
    // Leader is the authenticated user; payload leaderId never trusted.
    return wrap(leadEvent(horse, input.event, { leaderId: ctx.userId }),
      { leaderId: horse.leaderId });
  }),
  follow: op((ctx, input) => {
    const horse = ctx.state.get("horse");
    if (!horse) return { ok: false, reason: "no-horse-in-session" };
    return wrap(followStep(horse, {
      leaderPosition: isObj(input.leaderPosition)
        ? input.leaderPosition : null,
      heading: isObj(input.heading) ? input.heading : null,
      leadDistanceM: input.leadDistanceM, speedMps: input.speedMps,
      dtMs: input.dtMs }),
      { transformBasis: "caller leader transform + caller lead distance/speed (tuning-pending, no canon horse speed/distance)" });
  }),
  load: op((ctx, input) => {
    const horse = ctx.state.get("horse");
    if (!horse) return { ok: false, reason: "no-horse-in-session" };
    if (typeof input.itemId !== "string" || !input.itemId)
      {return bad("itemId");}
    const other = otherContainer(ctx, input, horse.id);
    if (!other.ok) return wrap(other, { cargoBasis });
    return wrap(loadCargo(horse, other.container, {
      itemId: input.itemId,
      quantity: Number.isInteger(input.quantity) ? input.quantity : 1 }),
      { cargoBasis });
  }),
  unload: op((ctx, input) => {
    const horse = ctx.state.get("horse");
    if (!horse) return { ok: false, reason: "no-horse-in-session" };
    if (typeof input.itemId !== "string" || !input.itemId)
      {return bad("itemId");}
    const other = otherContainer(ctx, input, horse.id);
    if (!other.ok) return wrap(other, { cargoBasis });
    return wrap(unloadCargo(horse, other.container, {
      itemId: input.itemId,
      quantity: Number.isInteger(input.quantity) ? input.quantity : 1 }),
      { cargoBasis });
  }),
});

// ---- B13 lands / main-arc-adjacent -------------------------------------

reg("bestiary-crucible-sere", "SY-C30", "cf.play.bestiaryCrucibleSere", {
  bestiary: op((ctx, input) => {
    const discoveredIds = discoveredOf(input);
    if (!discoveredIds) return bad("discoveredIds");
    const callerCrucible = isArr(input.crucibleRows);
    const callerSere = isArr(input.sereRegistry);
    const sereDoc = callerSere ? null
      : readJson("content/world/sere/bestiary.json");
    return wrap(crucibleSereBestiary({
      crucibleRows: callerCrucible ? input.crucibleRows
        : (creaturesFor("lattice-crucible") ?? []),
      sereRegistry: callerSere ? input.sereRegistry
        : (isArr(sereDoc?.creatures) ? sereDoc.creatures : []),
      discoveredIds }),
      { source: "content/world/lattice-crucible/creatures.json + content/world/sere/bestiary.json registry (sere has no creatures.json; registry is source of record)"
          + (callerCrucible || callerSere ? "; caller rows override labelled" : "") });
  }),
});

reg("capital-interiors-part2", "CP-W22", "cf.content.capitalInteriorsPart2", {
  part2: op((ctx, input) => {
    const caller = isArr(input.landDocs);
    const docs = caller ? input.landDocs
      : landDocs(["fantasy", "sovereign-ruins"]);
    if (!docs.length) {return { ok: false,
      reason: "settlement-specs-unavailable",
      note: "fantasy/sovereign-ruins CP-01 specs unreadable; interiors not invented" };}
    return wrap(capitalInteriorsPart2(docs),
      { source: caller ? "caller-supplied land docs"
          : "CP-01 fantasy (Sundering, part 1) + sovereign-ruins (part 2 queue) specs; generated layout data, editor placement proof-blocked-editor" });
  }),
  inn: op((ctx, input) => {
    const caller = isObj(input.zoneRow);
    const zones = caller ? null
      : rowsOf("content/world/concordia-hub/zones.json");
    const zoneRow = caller ? input.zoneRow
      : (zones ?? []).find((z) => z.name === "The Seven Spokes Inn") ?? null;
    return wrap(sevenSpokesInn(zoneRow),
      { source: caller ? "caller-supplied zone row"
          : "content/world/concordia-hub/zones.json Seven Spokes Inn sanctuary row + inn blueprint grammar" });
  }),
});

reg("crucible-settlements", "CP-W19", "cf.content.crucibleSettlements",
  settlementOps("lattice-crucible",
    (specs, npcs) => crucibleSettlements(specs, npcs)));
reg("dawn-settlements", "CP-W18", "cf.content.dawnSettlements",
  settlementOps("superhero",
    (specs, npcs) => dawnSettlements(specs, npcs),
    { dawnCanon: { ...DAWN_CANON } }));
reg("frontier-settlements", "CP-W17", "cf.content.frontierSettlements",
  settlementOps("concord-link-frontier",
    (specs, npcs) => frontierSettlements(specs, npcs)));

reg("faction-wars-visible", "AD-A28", "cf.play.factionWarsVisible", {
  wars: op((ctx, input) => {
    if (input.warRecords !== undefined && !isArr(input.warRecords))
      {return bad("warRecords");}
    const callerEdges = isArr(input.diplomaticEdges);
    const callerFactions = isArr(input.factions);
    const callerSettlements = isArr(input.settlements);
    const sereGraph = callerEdges ? null
      : readJson("content/world/sere/diplomatic_graph.json");
    return wrap(factionWarsVisible({
      diplomaticEdges: callerEdges ? input.diplomaticEdges
        : (isArr(sereGraph?.edges) ? sereGraph.edges : []),
      factions: callerFactions ? input.factions
        : WORLD_LANDS.flatMap((land) =>
            rowsOf(`content/world/${land}/factions.json`) ?? []),
      warRecords: input.warRecords ?? [],
      settlements: callerSettlements ? input.settlements
        : landDocs().flatMap((d) => d.settlements) }),
      { source: callerEdges ? "caller-supplied diplomatic edges"
          : "content/world/sere/diplomatic_graph.json relationship edges (cyber graph is an [AUTHOR] template and tunya graph is numeric trade/hostility, neither relationship-shaped — excluded and named, not promoted to war)",
        warRecordBasis: "caller-supplied war-campaign records labelled; blood_feud/tension/rivalry counted separately, never promoted to war; markers anchor at real CP-01 capitals or coords null" });
  }),
});

reg("regional-roads-b", "WF-W25", "cf.world.regionalRoadsB", {
  report: op((ctx, input) => {
    const caller = isArr(input.landDocs);
    let docs = caller ? input.landDocs : landDocs();
    if (typeof input.land === "string")
      {docs = docs.filter((d) => d.land === input.land);}
    if (!docs.length) {return { ok: false,
      reason: "settlement-specs-unavailable",
      land: input.land ?? null,
      note: "no CP-01 specs for that land; roads not invented" };}
    return wrap(regionalRoadsReport(docs),
      { source: caller ? "caller-supplied land docs"
          : "CP-01 neighbourRoads declared edges for every spec land; disconnected lands/components/unreachable pairs reported honestly, no road invented to force connectivity" });
  }),
});

reg("sere-settlements", "CP-W20", "cf.content.sereSettlements", {
  ...settlementOps("sere", (specs, npcs) => sereSettlements(specs, npcs),
    { sereCanon: { ...SERE_CANON } }),
  entry: op((ctx) => wrap(sereEntryCheck({ waystoneAttuned: false }),
    { userId: ctx.userId,
      attunementBasis: "waystone attunement is server progression evidence; client assertions stripped and attunement never assumed — entry refuses at the WF-12 gate until an attunement substrate feeds the dispatch ctx" })),
});

reg("tide-colossus", "SY-C33", "cf.combat.tideColossus", {
  land: op(() => wrap(tideLandAssignment(),
    { note: "authored DUNGEON_ENCOUNTERS.tide_colossus carries no land; Q14 home-land decision is Ramaj's, proof-blocked-decision" })),
  create: op((ctx, input) => {
    const r = createTideEncounter({
      partySize: input.partySize === undefined ? 1 : input.partySize,
      healthMul: input.healthMul === undefined ? 1 : input.healthMul,
      land: input.land === undefined ? null : input.land });
    if (!r.ok) return r;
    ctx.state.set("encounter", r.encounter);
    return { ok: true, encounter: { ...r.encounter },
      presenter: tidePresenter(r.encounter),
      stateBasis: "per-session encounter over authored boss table (baseHp/phases/lockout from dungeon-instance); persistence caller-side" };
  }),
  hit: op((ctx, input) => {
    const enc = ctx.state.get("encounter");
    if (!enc) {return { ok: false, reason: "no-encounter-in-session",
      note: "create the encounter first; session state is per user/world" };}
    // Attacker is the authenticated user; payload userId never trusted.
    // Damage is server-validated by the module against the shared cap.
    return wrap(applyTideHit(enc,
      { userId: ctx.userId, damage: input.damage }),
      { attackerId: ctx.userId, damageBy: { ...enc.damageBy } });
  }),
  presenter: op((ctx) => {
    const enc = ctx.state.get("encounter");
    if (!enc) return { ok: false, reason: "no-encounter-in-session" };
    return { ok: true, presenter: tidePresenter(enc),
      encounter: { id: enc.id, name: enc.name, hp: enc.hp,
        maxHp: enc.maxHp, status: enc.status,
        phaseName: enc.phaseName, land: enc.land } };
  }),
});

reg("wilderness-pois-b", "CP-W27", "cf.content.wildernessPoisB", {
  pois: op((ctx, input) => {
    const discoveredIds = discoveredOf(input);
    if (!discoveredIds) return bad("discoveredIds");
    const caller = isArr(input.landDocs);
    let docs = caller ? input.landDocs : landDocs();
    if (typeof input.land === "string")
      {docs = docs.filter((d) => d.land === input.land);}
    if (!docs.length) {return { ok: false,
      reason: "settlement-specs-unavailable", land: input.land ?? null,
      note: "no CP-01 specs for that land; POIs not invented" };}
    return wrap(wildernessPoisByLand(docs, { discoveredIds,
      assetRows: isArr(input.assetRows) ? input.assetRows : [] }),
      { source: caller ? "caller-supplied land docs"
          : "CP-01 npcAnchors (authored) kept distinct from derived-unverified road-midpoint candidates (name null); no authored wilderness POI table in tree, authoring/placement editor work",
        assetBasis: isArr(input.assetRows)
          ? "caller-supplied dressing asset rows; licence-safe derivation in module"
          : "no dressing asset rows supplied; POI candidates undressed, none invented" });
  }),
});

// ---- B14 chains / guild / stream / minigames / vehicles / WorldLaw -----

const audioAssets = () => {
  const key = "audioAssets";
  if (!cache.has(key)) {
    try {
      cache.set(key, fs.readdirSync(path.join(ROOT,
        "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/Footsteps"))
        .filter((f) => f.endsWith(".ogg")).sort()
        .map((f) => `Footsteps/${f}`));
    } catch { cache.set(key, []); }
  }
  return cache.get(key);
};

reg("ambient-audio-per-land", "AU-P06", "cf.audio.ambientPerLand", {
  perLand: op((ctx, input) => {
    if (input.landIds !== undefined && !strArr(input.landIds))
      {return bad("landIds");}
    const callerAssets = isArr(input.assets);
    return wrap(ambientPerLand({
      landIds: input.landIds ?? WORLD_LANDS,
      assets: callerAssets ? input.assets : audioAssets(),
      weather: typeof input.weather === "string" ? input.weather : "clear",
      phase: typeof input.phase === "string" ? input.phase : "day" }),
      { source: callerAssets ? "caller-supplied asset path rows"
          : "real Resources audio listing (Footsteps/*.ogg only); no ambient beds exist in tree, every land missing-named, none invented" });
  }),
  forLand: op((ctx, input) => {
    if (typeof input.landId !== "string" || !input.landId)
      {return bad("landId");}
    const callerAssets = isArr(input.assets);
    return wrap(ambientForLand({ landId: input.landId,
      assets: callerAssets ? input.assets : audioAssets() }),
      { source: callerAssets ? "caller-supplied asset path rows"
          : "real Resources audio listing (Footsteps only); ambient bed honest-missing" });
  }),
  modulation: op((ctx, input) => wrap(ambientModulation({
    weather: typeof input.weather === "string" ? input.weather : "clear",
    phase: typeof input.phase === "string" ? input.phase : "day" }),
    { basis: "weather/phase gain logic, factors tuning-pending; playback proof-blocked-runner" })),
});

reg("black-market-crime", "CI-14", "cf.economy.blackMarketCrime", {
  quote: op((ctx, input) => {
    // Sender kind is a founder-ruling gate (fictional npc/emergent
    // traffic only): the authenticated dispatch user is user traffic,
    // and a client senderKind assertion is never forwarded. Quotes
    // therefore refuse by name until a server NPC/emergent actor
    // substrate feeds the dispatch ctx — the CC/licence/heat gates in
    // the module still execute on the paths ahead of/behind it where
    // reachable (world + CC denomination refuse first). ccMoved 0.
    return wrap(blackMarketQuote({
      worldId: typeof input.worldId === "string"
        ? input.worldId : (ctx.worldId ?? null),
      artifact: isObj(input.artifact) ? input.artifact : null,
      senderKind: "user",
      priceSparks: Number.isFinite(input.priceSparks)
        ? input.priceSparks : null,
      currency: typeof input.currency === "string"
        ? input.currency : "sparks",
      heatState: isObj(input.heatState) ? input.heatState : null }),
      { userId: ctx.userId, ccMoved: 0,
        senderBasis: "authenticated user traffic; client senderKind assertions stripped (fictional-traffic-only founder ruling), NPC/emergent quote path needs a server actor substrate in dispatch ctx — named remainder; Sparks-only, licence gate enforced in module, settlement stays with Sparks substrate" });
  }),
});

reg("city-stream-screens", "CI-12", "cf.city.streamScreens", {
  screens: op((ctx, input) => {
    if (input.streams !== undefined && !isArr(input.streams))
      {return bad("streams");}
    return wrap(cityStreamScreens({
      cityId: typeof input.cityId === "string" ? input.cityId : null,
      streams: input.streams ?? [] }),
      { source: isArr(input.streams) && input.streams.length
          ? "caller-supplied city-streaming records; viewer counts pass through only when the record carries them, null = unknown never fabricated"
          : "no stream records supplied; honest idle/not-configured screen, no fake broadcast or viewer count" });
  }),
  descriptor: op((ctx, input) => {
    if (!isObj(input.stream)) return bad("stream");
    return wrap(streamScreenDescriptor(input.stream),
      { source: "caller-supplied city-streaming record; ended/malformed refused, viewer count from record or null" });
  }),
});

reg("concord-exchange", "CI-16", "cf.economy.concordExchange", {
  listing: op((ctx, input) => {
    const { lensIds, source } = lensIdsOf(input);
    // Seller is the authenticated user; payload sellerId never trusted.
    return wrap(exchangeListing({ sellerId: ctx.userId,
      artifact: isObj(input.artifact) ? input.artifact : null,
      lensId: typeof input.lensId === "string" ? input.lensId : null,
      lensIds: lensIds ?? [],
      priceCc: Number.isFinite(input.priceCc) ? input.priceCc : null,
      existingListingIds: strArr(input.existingListingIds)
        ? input.existingListingIds : [] }),
      { sellerId: ctx.userId, lensSource: source,
        recordBasis: "record-only asking price; money off, moneyMoved/ccMoved 0, licence tradeable-only (blocked/in-game/unknown refused, never upgraded); price-0 free listing stays valid" });
  }),
  listings: op((ctx, input) => {
    if (!isArr(input.inputs)) return bad("inputs");
    const { lensIds, source } = lensIdsOf(input);
    return wrap(exchangeListings(input.inputs.map((row) => ({
      ...(isObj(row) ? row : {}), sellerId: ctx.userId,
      lensIds: lensIds ?? [] }))),
      { sellerId: ctx.userId, lensSource: source,
        recordBasis: "record-only batch; seller forced from ctx on every row, duplicates refused, moneyMoved/ccMoved 0" });
  }),
});

reg("ground-vehicles", "SY-W35", "cf.vehicle.groundVehicles", {
  state: op((ctx, input) => {
    if (input.occupants !== undefined && !isArr(input.occupants))
      {return bad("occupants");}
    return wrap(groundVehicleState({
      kind: typeof input.kind === "string" ? input.kind : null,
      occupants: input.occupants ?? [],
      meshManifest: isObj(input.meshManifest) ? input.meshManifest : null }),
      { requestedBy: ctx.userId,
        meshBasis: isObj(input.meshManifest)
          ? "caller-supplied SY-06 mesh manifest rows"
          : "no SY-06 manifest supplied; vehicle mesh honest-missing (meshes missing in tree), state still derived from world-vehicles constants; fare recorded never charged, ccMoved 0" });
  }),
  move: op((ctx, input) => wrap(validateVehicleMove({
    from: isObj(input.from) ? input.from : null,
    to: isObj(input.to) ? input.to : null }),
    { userId: ctx.userId,
      moveBasis: "caller positions validated against MAX_POS_DELTA_M teleport bound; over-delta refused not clamped, position not server-verified here" })),
});

function guildTowns(input) {
  if (isArr(input.towns))
    {return { towns: input.towns, source: "caller-supplied derived-town rows" };}
  const layout = readJson("content/world/concordia-hub/city-layout.json");
  if (!layout || !isArr(layout.buildings))
    {return { towns: null, source: null };}
  return { towns: deriveTowns(layout).towns,
    source: "B8 deriveTowns over content/world/concordia-hub/city-layout.json" };
}

reg("guild-halls", "CI-10", "cf.city.guildHalls", {
  record: op((ctx, input) => {
    const { towns, source } = guildTowns(input);
    if (!towns) {return { ok: false, reason: "hub-layout-unavailable",
      note: "city-layout content unreadable; hall anchor not invented" };}
    return wrap(guildHallRecord({
      claim: isObj(input.claim) ? input.claim : null, towns,
      members: isArr(input.members) ? input.members : [] }),
      { source,
        claimBasis: "caller-supplied guild-substrate claim + membership rows; no claim record = no hall honest-empty, unknown district refused, coords never invented, rentCc/ccMoved 0" });
  }),
  access: op((ctx, input) => {
    const { towns, source } = guildTowns(input);
    if (!towns) return { ok: false, reason: "hub-layout-unavailable" };
    let hall = isObj(input.hall) ? input.hall : null;
    if (!hall && isObj(input.claim)) {
      const r = guildHallRecord({ claim: input.claim, towns,
        members: isArr(input.members) ? input.members : [] });
      if (!r.ok) return wrap(r, { source, userId: ctx.userId });
      hall = r.hall;
    }
    // Access user is the authenticated user; payload userId never trusted.
    return wrap(guildHallAccess({ hall, userId: ctx.userId,
      members: isArr(input.members) ? input.members : [] }),
      { source, userId: ctx.userId, hall,
        membershipBasis: "caller-supplied membership rows; server caller must source them from guild substrate, access only from stated member/officer facts — no fabricated members" });
  }),
  halls: op((ctx, input) => {
    const { towns, source } = guildTowns(input);
    if (!towns) return { ok: false, reason: "hub-layout-unavailable" };
    if (input.claims !== undefined && !isArr(input.claims))
      {return bad("claims");}
    return wrap(guildHalls({ claims: input.claims ?? [], towns,
      membersByOrg: isObj(input.membersByOrg) ? input.membersByOrg : {} }),
      { source,
        claimBasis: isArr(input.claims) && input.claims.length
          ? "caller-supplied claim records"
          : "no claim records supplied; honest-empty, no hall or members fabricated" });
  }),
});

reg("jobs-occupations", "SY-07", "cf.world.jobsOccupations", {
  registry: op((ctx, input) => {
    const caller = isObj(input.archetypeCensus);
    let census = input.archetypeCensus;
    if (!caller) {
      census = {};
      for (const land of WORLD_LANDS)
        {for (const npc of npcsFor(land) ?? [])
          {if (npc.archetype)
            {census[npc.archetype] = (census[npc.archetype] ?? 0) + 1;}}}
    }
    return wrap(jobRegistry({ archetypeCensus: census }),
      { source: caller ? "caller-supplied archetype census"
          : "archetype census from content/world/*/npcs.json authored rows (npcs-extra excluded, named); unmatched archetypes named with generic fallback labelled, no occupation invented; ccMoved 0" });
  }),
  state: op((ctx, input) => {
    if (typeof input.jobId !== "string" || !input.jobId) return bad("jobId");
    return wrap(occupationState({ jobId: input.jobId,
      tickCount: Number.isInteger(input.tickCount) ? input.tickCount : 0 }),
      { basis: "npc-jobs JOB_TYPES schedule + getCurrentPhase; observable surface descriptor only, placement not claimed" });
  }),
});

// Land-chain adapter shape: real authored quest dirs by default,
// completed/known sets labelled caller-supplied derivation inputs.
function chainExtras(input) {
  return {
    completedBasis: "caller-supplied completed-id set; derivation only (next-available), server caller must source completion from quest journal/sync — no progress granted here",
    knownBasis: isArr(input.knownQuestIds)
      ? "caller-supplied known quest ids"
      : "all authored quest ids in content (external gates resolve against the authored corpus)",
    grokBasis: "CP-03 Grok slices NOT FOUND honest-empty; AD-A15 editor placement labelled, not claimed" };
}
const chainSets = (input) => ({
  knownQuestIds: strArr(input.knownQuestIds) ? input.knownQuestIds
    : allQuests().map((q) => q.id),
  completedIds: strArr(input.completedIds) ? input.completedIds : [],
});
const chainBad = (input) =>
  (input.completedIds !== undefined && !strArr(input.completedIds))
  || (input.knownQuestIds !== undefined && !strArr(input.knownQuestIds));

reg("land-chains-crime-grid", "AD-A18", "cf.quest.crimeGridChains", {
  chains: op((ctx, input) => {
    if (chainBad(input)) return bad("completedIds/knownQuestIds");
    const caller = isArr(input.crimeQuests) || isArr(input.gridQuests);
    return wrap(crimeGridChains({
      crimeQuests: isArr(input.crimeQuests) ? input.crimeQuests
        : subWorldQuests("crime"),
      gridQuests: isArr(input.gridQuests) ? input.gridQuests
        : subWorldQuests("cyber"),
      ...chainSets(input) }),
      { source: caller ? "caller-supplied quest rows"
          : "content/quests/sub-worlds/crime + cyber authored chains",
        ...chainExtras(input) });
  }),
});

reg("land-chains-crucible-tunya-sere", "AD-A20",
  "cf.quest.crucibleTunyaSereChains", {
  chains: op((ctx, input) => {
    if (chainBad(input)) return bad("completedIds/knownQuestIds");
    const caller = isArr(input.crucibleQuests) || isArr(input.tunyaQuests)
      || isArr(input.sereQuests);
    return wrap(crucibleTunyaSereChains({
      crucibleQuests: isArr(input.crucibleQuests) ? input.crucibleQuests
        : subWorldQuests("lattice-crucible"),
      tunyaQuests: isArr(input.tunyaQuests) ? input.tunyaQuests
        : landDirQuests("tunya"),
      sereQuests: isArr(input.sereQuests) ? input.sereQuests
        : landDirQuests("sere"),
      ...chainSets(input) }),
      { source: caller ? "caller-supplied quest rows"
          : "sub-worlds/lattice-crucible + content/world/tunya/quests + content/world/sere/quests/main-arc authored chains; hub->Sere bridge unauthored and named in module result, never invented",
        ...chainExtras(input) });
  }),
});

reg("land-chains-sundering-dawn", "AD-A19", "cf.quest.sunderingDawnChains", {
  chains: op((ctx, input) => {
    if (chainBad(input)) return bad("completedIds/knownQuestIds");
    const caller = isArr(input.sunderingQuests) || isArr(input.dawnQuests);
    return wrap(sunderingDawnChains({
      sunderingQuests: isArr(input.sunderingQuests)
        ? input.sunderingQuests : subWorldQuests("fantasy"),
      dawnQuests: isArr(input.dawnQuests) ? input.dawnQuests
        : subWorldQuests("superhero"),
      ...chainSets(input) }),
      { source: caller ? "caller-supplied quest rows"
          : "content/quests/sub-worlds/fantasy (Sundering) + superhero (Dawn, B13 canon) authored chains",
        ...chainExtras(input) });
  }),
});

reg("minigames", "CI-13", "cf.city.minigames", {
  registry: op(() => wrap(minigameRegistry(),
    { source: "real sport-minigames packs + minigame-resolvers + basketball/racing match-state modules; entrySparks null everywhere — no audited code charges entry, no fee invented, ccMoved 0" })),
  score: op((ctx, input) => {
    if (typeof input.id !== "string" || !input.id) return bad("id");
    return wrap(scoreMinigame(input.id,
      isObj(input.input) ? input.input : {}),
      { playerId: ctx.userId,
        scoreBasis: "deterministic module scoring on caller game input; player stamped from ctx, match-state games refuse stateless score, entrySparks null, ccMoved 0" });
  }),
});

reg("mounts-per-land", "SY-05", "cf.vehicle.mountsPerLand", {
  perLand: op((ctx, input) => {
    const caller = isArr(input.lands);
    const lands = caller ? input.lands
      : WORLD_LANDS.map((landId) => ({ landId,
          creatures: creaturesFor(landId) }));
    return wrap(mountsPerLand(lands),
      { source: caller ? "caller-supplied per-land creature rows"
          : "content/world/*/creatures.json topology/size rows judged by mount-eligibility; creature rows carry no mass so candidates stay unconfirmed, speed null tuning-pending, sere/tunya missing-named; SY-W32 editor mount labelled" });
  }),
  forLand: op((ctx, input) => {
    if (typeof input.landId !== "string" || !input.landId)
      {return bad("landId");}
    const caller = isArr(input.creatures);
    return wrap(mountsForLand({ landId: input.landId,
      creatures: caller ? input.creatures : creaturesFor(input.landId) }),
      { source: caller ? "caller-supplied creature rows"
          : `content/world/${input.landId}/creatures.json (absent = honest-missing)` });
  }),
});

reg("worldlaw-mechanics", "SY-08", "cf.world.worldLawMechanics", {
  forLand: op((ctx, input) => {
    const landId = typeof input.landId === "string" ? input.landId : "tunya";
    const callerMeta = isObj(input.meta);
    const meta = callerMeta ? input.meta : metaFor(landId);
    if (!meta) {return { ok: false, reason: "canon-meta-unavailable",
      landId, note: `content/world/${landId}/meta.json unreadable; land not invented` };}
    // Q12a mechanics OFF: flagOn is forced false regardless of payload
    // or the cf.world.worldLawMechanics dispatch flag — describe only.
    return wrap(worldLawForLand({ meta,
      lorePresent: callerMeta ? input.lorePresent === true
        : lorePresent(landId),
      worldLaws: isObj(input.worldLaws) ? input.worldLaws : null,
      flagOn: false }),
      { source: callerMeta ? "caller-supplied canon meta row"
          : `content/world/${landId}/meta.json + lore.json presence only (no lore invented/paraphrased); no per-land laws.json override in tree`,
        q12aGate: "mechanics inactive by adapter force (Q12a Ramaj review undecided); derived rules are inactive data, enforcement off" });
  }),
  assess: op((ctx, input) => {
    const landId = typeof input.landId === "string" ? input.landId : "tunya";
    const callerMeta = isObj(input.meta);
    const meta = callerMeta ? input.meta : metaFor(landId);
    if (!meta) return { ok: false, reason: "canon-meta-unavailable", landId };
    if (typeof input.crime !== "string" || !input.crime) return bad("crime");
    return wrap(worldLawAssess({ meta,
      worldLaws: isObj(input.worldLaws) ? input.worldLaws : null,
      crime: input.crime,
      zoneLawfulness: typeof input.zoneLawfulness === "string"
        ? input.zoneLawfulness : "lawful",
      flagOn: false }),
      { source: callerMeta ? "caller-supplied canon meta row"
          : `content/world/${landId}/meta.json via law.js catalog`,
        q12aGate: "assessment is data only; enforced:false forced by adapter (Q12a undecided), payload flagOn never forwarded" });
  }),
});
