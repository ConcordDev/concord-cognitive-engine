// server/lib/concordia-integration-phase4.js
//
// Concordia integration Phase 4 (B15 MMO + B16 companions/raids/
// dungeons/localization/accessibility): explicit adapters registering
// every Phase-4 wire module with the shared concordia:system consumer
// (concordia-system-consumer.js). Each operation executes real module
// behaviour on validated input; stateful stores (anti-cheat log,
// nameplate safety, party-dungeon/raid instances, companion state)
// live in ctx.state (per system/user/world, forgotten on disconnect —
// persistence remains caller-side where the module says so; the
// party-dungeon store is the opener's session store; the raid store
// is shared across users (Phase 5, AD-04: every roster member must
// be able to hit the same instance through the consumer — membership
// is enforced inside the store, hitter forced from ctx). Both are
// in-memory TEST stores; prod is the dungeon-instance DB adapter,
// named not faked).
// Flags verified against unity-bridge CONCORDIA_HELLO_FLAGS + module
// headers + ConcordiaFlags constants (inventory correction: nameplates
// cf.ui.nameplates. -> cf.ui.nameplates, terminal dot dropped; every
// other Phase-4 flag matched all three sources verbatim, all default
// OFF — only cf.anim.locomotionPolish + cf.net.livingHub are true
// platform-wide and neither is a Phase-4 system).
// Library/test-only rows are NOT registered: concordia-gate6-checklist
// (GATE-6 checklist evaluator; gate NOT claimed passed, future
// consumer is the GATE-6 review), concordia-cloud-streaming-spike
// (PF-08 Q17 decision-brief cost model; no runtime/spend path),
// concordia-load-bots (MU-01 test-only local load harness; capacity
// not claimed), concordia-two-client-test (MU-M10 test-only scenario
// harness; Unity leg proof-blocked-runner).
// Gateway duplicates stay untouched: legacy party:request
// (concordia-play handlePartyRequest), MU-06 resume dedupe and MU-04
// single-stream in godot-gateway.js are not Phase-4 wire modules, so
// no gateway edit is made and flag-off legacy behaviour is
// byte-identical; these systems are reached only through the
// flag-gated concordia:system consumer with real per-user state.
// Identity is forced from ctx.userId (anti-cheat subject, nameplate
// viewer/reporter, overflow assignee, party-dungeon/raid hitter,
// party-HUD viewer, companion recruiter, lockout subject); payload
// identity fields are never trusted, and party rosters must include
// the authenticated user or the op refuses by name. Client assertions
// of SERVER truth are not forwarded: anti-cheat enforce + teleport
// tokens (log-only through this consumer; enforcement is an operator
// config with no ctx substrate yet), overflow partyInstance (party
// togetherness needs a server party record), companion registries
// (server-compiled from authored rows only). Caller data rows
// (nameplate identities, cell population, party members, vitals,
// remote-player samples, subtitle lines, translation tables) are
// accepted only as labelled caller-supplied rows; the server caller
// must source them from their substrates (presence/AOI/server hp).
// Honest-empty preserved, never invented: companion registry 0
// markers over 137 NPC + 32 creature rows (recruit refused), dungeon
// roster 2 authored + 33 gap vs ~35, raids exactly the 2 authored
// bosses (Hollow Warden / Tide Colossus), localization 210 source
// strings over 60 root quests with 0 supplied locales (missing keys
// named, no fake locale). Money off / CC record-only: party-dungeon
// and raid loot eligibility ccMoved 0, nothing minted. Anti-cheat is
// log-only here: violations recorded, moves accepted, nobody banned
// or kicked. Overflow capacity + raid party bounds + anti-cheat rate
// bound are tuning-pending proposals, labelled in results.
// Substrate imports beyond the 11 wire modules: concordia-social-
// safety createSocialSafetyStore (MA-08 store nameplates/companions
// state they reuse), concordia-companions-content
// compileCompanionRegistry (CP-11 census over real authored rows),
// concordia-raid-roster compileRaidRoster (CP-12 authored bosses).
// This file must not import unity-bridge/domains/gateway (circular);
// gateway+domain import the index. Accessibility settings honour
// reducedMotion through the module normalizer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerConcordiaSystem } from "./concordia-system-consumer.js";
import { createSocialSafetyStore } from "./concordia-social-safety.js";
import { compileCompanionRegistry } from "./concordia-companions-content.js";
import { compileRaidRoster } from "./concordia-raid-roster.js";
// B15 MMO
import { ANTICHEAT_TUNING, createAntiCheat } from "./concordia-anti-cheat-basics.js";
import { deriveNameplates, nameplateAction } from "./concordia-nameplates.js";
import { OVERFLOW_TUNING, assignCellInstance, presenceKey } from "./concordia-overflow-instances.js";
import { createPartyDungeonStore } from "./concordia-party-dungeon.js";
import { derivePartyHud } from "./concordia-party-hud.js";
import { REMOTE_TUNING, deriveRemotePlayers } from "./concordia-remote-players.js";
// B16 companions/raids/dungeons/localization/accessibility
import { CONTRAST_MIN, accessibilityAudit, auditPalettes, auditSubtitles, normalizeAccessibilitySettings } from "./concordia-accessibility-audit.js";
import { COMPANION_COMMANDS, LOYALTY_TUNING, createCompanionStore } from "./concordia-companions.js";
import { DUNGEON_TARGET, compileDungeonRoster } from "./concordia-dungeon-roster.js";
import { SOURCE_LOCALE, extractStringTable, validateLocale, localize, localizationReport } from "./concordia-localization.js";
import { RAID_TUNING, createRaidStore } from "./concordia-raids.js";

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
  registerConcordiaSystem({ id, ticket, flag, phase: 4, operations });
}
const op = (run) => ({ run });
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
// Party roster from caller rows, authenticated user must be a member:
// a client cannot open/inspect a party it is not in, and member ids
// are deduplicated strings only.
function partyOf(ctx, input) {
  const party = isObj(input.party) ? input.party : null;
  if (!party || !strArr(party.members) || !party.members.length)
    {return { error: { ok: false, reason: "party-required",
      note: "party.members must be non-empty caller-supplied member ids" } };}
  const members = [...new Set(party.members)];
  if (!members.includes(ctx.userId))
    {return { error: { ok: false, reason: "viewer-not-in-party",
      userId: ctx.userId,
      note: "authenticated user is not in the supplied party roster; roster not trusted for other parties" } };}
  return { party: { id: typeof party.id === "string" ? party.id : null,
    leaderId: typeof party.leaderId === "string" ? party.leaderId : null,
    members } };
}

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
const WORLD_LANDS = ["concord-link-frontier", "concordia-hub", "crime",
  "cyber", "fantasy", "lattice-crucible", "sere", "sovereign-ruins",
  "superhero", "tunya"];
const SPEC_LANDS = WORLD_LANDS.filter((l) => l !== "concordia-hub");
const SUBWORLD_QUEST_LANDS = ["concord-link-frontier", "crime", "cyber",
  "fantasy", "lattice-crucible", "sovereign-ruins", "superhero"];
const rootQuests = () =>
  listJson("content/quests").flatMap((rel) => rowsOf(rel) ?? []);
function allQuests() {
  if (!cache.has("allQuests")) {
    const quests = [...rootQuests()];
    for (const land of SUBWORLD_QUEST_LANDS)
      {for (const rel of listJson(`content/quests/sub-worlds/${land}`))
        {quests.push(...(rowsOf(rel) ?? []));}}
    for (const rel of listJson("content/world/tunya/quests"))
      {quests.push(...(rowsOf(rel) ?? []));}
    for (const rel of listJson("content/world/sere/quests"))
      {quests.push(...(rowsOf(rel) ?? []));}
    cache.set("allQuests", quests);
  }
  return cache.get("allQuests");
}
const allNpcs = () => WORLD_LANDS.flatMap(
  (land) => rowsOf(`content/world/${land}/npcs.json`) ?? []);
const allCreatures = () => WORLD_LANDS.flatMap(
  (land) => rowsOf(`content/world/${land}/creatures.json`) ?? []);
// Real concordia lib sources for the AU-P14 scan (cached; the audit
// reports what it finds, violations are never smoothed).
function libSources() {
  if (!cache.has("libSources")) {
    const dir = path.join(ROOT, "server/lib");
    let names = [];
    try {
      names = fs.readdirSync(dir)
        .filter((f) => f.startsWith("concordia-") && f.endsWith(".js"))
        .sort();
    } catch { names = []; }
    cache.set("libSources", names.map((name) => {
      try {
        return { name, text: fs.readFileSync(path.join(dir, name), "utf8") };
      } catch { return { name, text: "" }; }
    }));
  }
  return cache.get("libSources");
}

// ---- B15 MMO ----------------------------------------------------------

reg("anti-cheat-basics", "MU-02", "cf.net.antiCheat", {
  // Log-only through this consumer: the flag turning the system on
  // enables recording, never punishment. Payload enforce:true is a
  // client assertion of operator config and is stripped (named in
  // the result); ban/kick do not exist in this module at all.
  checkMove: op((ctx, input) => {
    const next = isObj(input.next) ? input.next : null;
    if (!next || ![next.x, next.y, next.z].every(Number.isFinite))
      {return bad("next");}
    const store = stateful(ctx, "anticheat", () => ({
      ac: createAntiCheat({ enabled: true, enforce: false }),
      prev: null, prevAtMs: null, seq: 0 }));
    const nowMs = nowOf(ctx, input);
    const dtMs = Number.isFinite(input.dtMs) ? input.dtMs
      : (store.prevAtMs === null ? 0 : nowMs - store.prevAtMs);
    const r = store.ac.checkMove({ userId: ctx.userId,
      prev: store.prev, next, dtMs, seq: ++store.seq, nowMs });
    store.prev = next; store.prevAtMs = nowMs;
    return wrap(r, { userId: ctx.userId, mode: r.mode,
      enforcement: "log-only through concordia:system; enforce is operator config, not client-assertable",
      enforceStripped: input.enforce === true ? true : undefined,
      punished: false, tuning: ANTICHEAT_TUNING });
  }),
  violations: op((ctx) => {
    const store = stateful(ctx, "anticheat", () => ({
      ac: createAntiCheat({ enabled: true, enforce: false }),
      prev: null, prevAtMs: null, seq: 0 }));
    const rows = store.ac.violations()
      .filter((v) => v.userId === ctx.userId);
    return { ok: true, userId: ctx.userId, violations: rows,
      count: rows.length, mode: "log-only", punished: false,
      note: "own recorded violations only; log-only never bans/kicks" };
  }),
  teleportToken: op((ctx) => ({ ok: false,
    reason: "teleport-token-server-issued-only", userId: ctx.userId,
    note: "respawn/teleport tokens are issued by server systems, never self-issued through the consumer" })),
});

reg("nameplates", "MU-M03", "cf.ui.nameplates", {
  plates: op((ctx, input) => {
    if (input.players !== undefined && !isArr(input.players))
      {return bad("players");}
    const safety = stateful(ctx, "safety", () => createSocialSafetyStore());
    const plates = deriveNameplates({ viewerId: ctx.userId,
      players: input.players ?? [], safety });
    return { ok: true, viewerId: ctx.userId, plates,
      count: plates.length,
      blockedExcluded: safety.blockedFor(ctx.userId).length,
      source: "caller-supplied identity rows (server caller sources from presence); missing display name stays null, never invented" };
  }),
  action: op((ctx, input) => {
    if (typeof input.targetId !== "string" || !input.targetId)
      {return bad("targetId");}
    if (typeof input.action !== "string") return bad("action");
    const safety = stateful(ctx, "safety", () => createSocialSafetyStore());
    const r = nameplateAction({ safety, viewerId: ctx.userId,
      targetId: input.targetId, action: input.action,
      category: input.category,
      detail: typeof input.detail === "string" ? input.detail : "",
      nowMs: nowOf(ctx, input) });
    return wrap(r, { viewerId: ctx.userId,
      note: "MA-08 store: report recorded pending for moderation queue, no outcome claimed; block/mute enforced in this viewer's derivations" });
  }),
});

reg("overflow-instances", "MU-05", "cf.net.overflowInstances", {
  assign: op((ctx, input) => {
    if (typeof input.cellKey !== "string" || !input.cellKey)
      {return bad("cellKey");}
    if (input.population !== undefined
        && (!Number.isInteger(input.population) || input.population < 0))
      {return bad("population");}
    // partyInstance is a server party-record assertion; a client
    // naming an instance could join another party's cell, so it is
    // stripped until a server party substrate feeds ctx (named).
    const r = assignCellInstance({ cellKey: input.cellKey,
      userId: ctx.userId, population: input.population ?? 0,
      partyInstance: null, enabled: true });
    return wrap(r, { userId: ctx.userId,
      presenceKey: presenceKey(r),
      partyInstanceStripped: input.partyInstance ? true : undefined,
      partyNote: input.partyInstance
        ? "party-together assignment needs a server party record; client-named instance not trusted"
        : undefined,
      tuning: OVERFLOW_TUNING,
      source: "population is caller-supplied (server caller sources from presence/AOI); assignment deterministic per userId so resume lands on the same instance" });
  }),
});

reg("party-dungeon", "MU-M08", "cf.social.partyDungeon", {
  open: op((ctx, input) => {
    const { party, error } = partyOf(ctx, input);
    if (error) return error;
    const store = stateful(ctx, "partyDungeon",
      () => createPartyDungeonStore());
    const r = store.open({ party, nowMs: nowOf(ctx, input),
      healthMul: Number.isFinite(input.healthMul) ? input.healthMul : 1 });
    return wrap(r, { userId: ctx.userId, ccMoved: 0,
      storeKind: store.storeKind,
      note: "Hollow Warden encounter over authored definition; loot eligibility record-only, nothing minted, money off" });
  }),
  hit: op((ctx, input) => {
    if (typeof input.instanceId !== "string" || !input.instanceId)
      {return bad("instanceId");}
    const store = stateful(ctx, "partyDungeon",
      () => createPartyDungeonStore());
    const r = store.hit({ instanceId: input.instanceId,
      userId: ctx.userId, damage: input.damage,
      nowMs: nowOf(ctx, input) });
    return wrap(r, { userId: ctx.userId, ccMoved: 0,
      note: "hitter forced from authenticated user; damage cap reject-not-clamp in module" });
  }),
  lockout: op((ctx, input) => {
    const store = stateful(ctx, "partyDungeon",
      () => createPartyDungeonStore());
    return { ok: true, userId: ctx.userId,
      ...store.lockoutFor(ctx.userId, nowOf(ctx, input)),
      storeKind: store.storeKind };
  }),
});

reg("party-hud", "MU-M07", "cf.ui.partyHud", {
  hud: op((ctx, input) => {
    const { party, error } = partyOf(ctx, input);
    if (error) return error;
    if (input.vitalsByUser !== undefined && !isObj(input.vitalsByUser))
      {return bad("vitalsByUser");}
    const r = derivePartyHud({ party,
      vitalsByUser: input.vitalsByUser ?? {} });
    return wrap(r, { viewerId: ctx.userId,
      source: "caller-supplied server hp records (server caller sources from vitals substrate); missing hp stays null, never rendered full" });
  }),
});

reg("remote-players", "MU-M02", "cf.net.remotePlayers", {
  derive: op((ctx, input) => {
    if (input.streams !== undefined && !isObj(input.streams))
      {return bad("streams");}
    const streams = { ...(input.streams ?? {}) };
    const selfExcluded = Object.hasOwn(streams, ctx.userId);
    delete streams[ctx.userId];
    const nowMs = nowOf(ctx, input);
    const players = deriveRemotePlayers({ streams, nowMs,
      staleMs: Number.isFinite(input.staleMs) ? input.staleMs : undefined });
    return { ok: true, viewerId: ctx.userId, players,
      counts: { streams: Object.keys(streams).length,
        present: players.filter((p) => p.present).length,
        absent: players.filter((p) => !p.present).length },
      selfExcluded,
      tuning: REMOTE_TUNING,
      source: "caller-supplied move-stream samples (server caller sources from AOI/gateway stream); no samples = absent, never invented at origin; no extrapolation past newest sample" };
  }),
});

// ---- B16 companions/raids/dungeons/localization/accessibility --------

reg("accessibility-audit", "AU-03", "cf.ui.accessibilityAudit", {
  audit: op((ctx, input) => {
    if (input.lines !== undefined && !isArr(input.lines))
      {return bad("lines");}
    // Sources are the real server/lib concordia tree, never caller
    // text: a client cannot audit a doctored source set into a pass.
    const r = accessibilityAudit({ sources: libSources(),
      lines: input.lines ?? [],
      background: typeof input.background === "string"
        ? input.background : "#101418" });
    return wrap(r, { userId: ctx.userId, contrastMin: CONTRAST_MIN,
      source: "real server/lib/concordia-*.js sources (AU-P14 scan) + AU-P13 palettes + caller subtitle lines; violations named, never smoothed; presentation checklist proof-blocked-editor/runner" });
  }),
  palettes: op((ctx, input) => wrap(auditPalettes({
    background: typeof input.background === "string"
      ? input.background : "#101418" }),
    { contrastMin: CONTRAST_MIN,
      note: "WCAG AA normal-text minimum; failing role pairs named with exact ratios" })),
  subtitles: op((ctx, input) => {
    if (input.lines !== undefined && !isArr(input.lines))
      {return bad("lines");}
    return wrap(auditSubtitles({ lines: input.lines ?? [] }),
      { source: "caller-supplied subtitle lines; speaker null where source has none, not invented" });
  }),
  settings: op((ctx, input) => {
    const stored = isObj(input.settings) ? input.settings : {};
    return { ok: true, userId: ctx.userId,
      settings: normalizeAccessibilitySettings(stored),
      note: "text scale clamped, reducedMotion honoured as stored, unknown palette mode falls back to default named" };
  }),
});

reg("companions", "AD-05", "cf.play.companions", {
  registry: op((ctx) => {
    const registry = compileCompanionRegistry({ npcs: allNpcs(),
      creatures: allCreatures(), quests: allQuests() });
    return { ok: true, userId: ctx.userId, ...registry,
      commands: COMPANION_COMMANDS, loyalty: LOYALTY_TUNING,
      source: "CP-11 census over real authored rows (content/world/*/npcs.json + creatures.json, quests for hook resolution); archetypes counted, never promoted without an explicit marker" };
  }),
  recruit: op((ctx, input) => {
    if (typeof input.companionId !== "string" || !input.companionId)
      {return bad("companionId");}
    // Registry is server-compiled from authored rows only; a caller
    // registry would invent companions and is never accepted.
    const store = stateful(ctx, "companions", () => createCompanionStore({
      registry: compileCompanionRegistry({ npcs: allNpcs(),
        creatures: allCreatures(), quests: allQuests() }),
      safety: stateful(ctx, "safety", () => createSocialSafetyStore()) }));
    const r = store.recruit({ userId: ctx.userId,
      companionId: input.companionId, nowMs: nowOf(ctx, input) });
    return wrap(r, { userId: ctx.userId,
      registryHonestEmpty: store.registryHonestEmpty(),
      callerRegistryStripped: input.registry ? true : undefined,
      note: "recruiter forced from authenticated user; honest-empty CP-11 registry refuses by name, no companion invented" });
  }),
  command: op((ctx, input) => {
    const store = stateful(ctx, "companions", () => createCompanionStore({
      registry: compileCompanionRegistry({ npcs: allNpcs(),
        creatures: allCreatures(), quests: allQuests() }) }));
    return wrap(store.command({ userId: ctx.userId,
      command: input.command }),
      { userId: ctx.userId, commands: COMPANION_COMMANDS });
  }),
  state: op((ctx) => {
    const store = stateful(ctx, "companions", () => createCompanionStore({
      registry: compileCompanionRegistry({ npcs: allNpcs(),
        creatures: allCreatures(), quests: allQuests() }) }));
    return { ok: true, userId: ctx.userId,
      state: store.stateFor(ctx.userId),
      registrySize: store.registrySize(),
      registryHonestEmpty: store.registryHonestEmpty(),
      loyalty: LOYALTY_TUNING, storeKind: store.storeKind };
  }),
});

reg("dungeon-roster", "AD-03", "cf.play.dungeonRoster", {
  roster: op((ctx, input) => {
    if (input.landIds !== undefined && !strArr(input.landIds))
      {return bad("landIds");}
    const landIds = (input.landIds ?? SPEC_LANDS).slice(0, 32);
    const r = compileDungeonRoster({ landIds });
    return wrap(r, { userId: ctx.userId, target: DUNGEON_TARGET,
      source: "authored DUNGEON_ENCOUNTERS + AD-A29 per-land registry; neither encounter carries a land field, both unassigned named; gap vs ~35 named, no dungeon invented" });
  }),
  encounter: op((ctx, input) => {
    if (typeof input.dungeonId !== "string" || !input.dungeonId)
      {return bad("dungeonId");}
    const r = compileDungeonRoster({ landIds: SPEC_LANDS });
    const dungeon = r.dungeons.find((d) => d.dungeonId === input.dungeonId);
    if (!dungeon) {return { ok: false, reason: "unknown-dungeon",
      dungeonId: input.dungeonId,
      authored: r.dungeons.map((d) => d.dungeonId),
      gap: r.reconciliation.gap,
      note: "only authored encounters resolve; the 33-dungeon gap is not filled by guess" };}
    return { ok: true, userId: ctx.userId, dungeon,
      reconciliation: r.reconciliation };
  }),
});

reg("localization", "AU-02", "cf.ui.localization", {
  // Default basis is the 60 root quests (content/quests/*.json) =
  // 210 source strings, recomputed; sub-world quest strings are a
  // named exclusion of this basis, not silently merged. Caller quest
  // rows are labelled; locales exist only if caller supplies tables.
  report: op((ctx, input) => {
    if (input.quests !== undefined && !isArr(input.quests))
      {return bad("quests");}
    if (input.locales !== undefined && !isObj(input.locales))
      {return bad("locales");}
    const quests = input.quests ?? rootQuests();
    const r = localizationReport({ quests,
      uiStrings: isObj(input.uiStrings) ? input.uiStrings : {},
      locales: input.locales ?? {} });
    const limit = limitOf(input, 25, 500);
    return { ok: true, userId: ctx.userId,
      sourceLocale: SOURCE_LOCALE,
      counts: r.table.counts, problems: r.table.problems,
      honestEmpty: r.table.honestEmpty,
      keys: sampleOf(r.table.keys, limit),
      suppliedLocales: r.suppliedLocales,
      locales: r.locales.map((l) => ({ locale: l.locale,
        total: l.total, translated: l.translated,
        missing: sampleOf(l.missing, limit),
        placeholderMismatches: l.placeholderMismatches,
        extra: l.extra, complete: l.complete, note: l.note })),
      localesNote: r.localesNote, editorProof: r.editorProof,
      basis: input.quests
        ? "caller-supplied quest rows"
        : "content/quests root quests only (60 authored); sub-world/tunya/sere quest strings excluded from this basis, named" };
  }),
  validate: op((ctx, input) => {
    if (typeof input.locale !== "string" || !input.locale)
      {return bad("locale");}
    if (input.translations !== undefined && !isObj(input.translations))
      {return bad("translations");}
    const table = extractStringTable({ quests: rootQuests(),
      uiStrings: isObj(input.uiStrings) ? input.uiStrings : {} });
    const r = validateLocale(table, input.locale,
      input.translations ?? {});
    const limit = limitOf(input, 25, 500);
    return { ok: true, userId: ctx.userId, locale: r.locale,
      total: r.total, translated: r.translated,
      missing: sampleOf(r.missing, limit),
      placeholderMismatches: r.placeholderMismatches,
      extra: r.extra, complete: r.complete, note: r.note,
      basis: "210-string source table over 60 root quests, recomputed per call" };
  }),
  localize: op((ctx, input) => {
    if (typeof input.key !== "string" || !input.key) return bad("key");
    if (typeof input.locale !== "string" || !input.locale)
      {return bad("locale");}
    const table = extractStringTable({ quests: rootQuests() });
    const r = localize(table, isObj(input.locales) ? input.locales : {},
      input.locale, input.key);
    return wrap(r, { userId: ctx.userId,
      note: "fallback chain exact -> language -> source -> key itself, named via fellBack/localeUsed; nothing machine-translated" });
  }),
});

// Shared raid store (Phase 5): one instance registry for all users,
// so an 8-player party's members hit the same raid through the
// consumer. In-memory TEST store; prod = dungeon-instance DB.
let sharedRaidStore = null;
const raidStore = () => (sharedRaidStore ??= createRaidStore());
const raidMembers = new Map(); // instanceId -> members (abandon gate)

reg("raids", "AD-04", "cf.play.raids", {
  roster: op((ctx) => {
    const r = compileRaidRoster();
    return { ok: true, userId: ctx.userId, ...r, tuning: RAID_TUNING,
      note: "exactly the authored bosses; party-size bounds are tuning-pending proposals, no canon raid size authored (CP-12)" };
  }),
  open: op((ctx, input) => {
    if (typeof input.raidId !== "string" || !input.raidId)
      {return bad("raidId");}
    const { party, error } = partyOf(ctx, input);
    if (error) return error;
    const store = raidStore();
    const r = store.open({ raidId: input.raidId, party,
      nowMs: nowOf(ctx, input),
      healthMul: Number.isFinite(input.healthMul) ? input.healthMul : 1 });
    if (r.ok) raidMembers.set(r.raid.id, party.members);
    return wrap(r, { userId: ctx.userId, ccMoved: 0,
      storeKind: store.storeKind,
      note: "HP from authored boss definition x party scaling in module; loot eligibility record-only, nothing minted, money off" });
  }),
  hit: op((ctx, input) => {
    if (typeof input.instanceId !== "string" || !input.instanceId)
      {return bad("instanceId");}
    const store = raidStore();
    const r = store.hit({ instanceId: input.instanceId,
      userId: ctx.userId, damage: input.damage,
      nowMs: nowOf(ctx, input) });
    return wrap(r, { userId: ctx.userId, ccMoved: 0,
      note: "hitter forced from authenticated user; damage cap reject-not-clamp in module" });
  }),
  abandon: op((ctx, input) => {
    if (typeof input.instanceId !== "string" || !input.instanceId)
      {return bad("instanceId");}
    const members = raidMembers.get(input.instanceId);
    if (members && !members.includes(ctx.userId))
      {return { ok: false, reason: "not-a-raid-member",
        userId: ctx.userId };}
    const store = raidStore();
    return wrap(store.abandon({ instanceId: input.instanceId }),
      { userId: ctx.userId, ccMoved: 0 });
  }),
  lockout: op((ctx, input) => {
    if (typeof input.raidId !== "string" || !input.raidId)
      {return bad("raidId");}
    const store = raidStore();
    return { ok: true, userId: ctx.userId, raidId: input.raidId,
      ...store.lockoutFor(input.raidId, ctx.userId, nowOf(ctx, input)),
      storeKind: store.storeKind };
  }),
});
