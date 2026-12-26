
// SY-C34 world boss spawns + Dawn nemesis. Spawn state derives
// ONLY from the real authored boss registry
// (DUNGEON_ENCOUNTERS: hollow_warden, tide_colossus) plus a
// caller-supplied schedule ({bossId, startsAtEpoch}) and window —
// no cadence/window is invented, and with no schedule the board
// is honest-empty (no fake spawn is ever presented). Unknown boss
// ids are refused by name. Dawn nemesis: the authored
// ideological_nemesis relationship rows in superhero npcs.json
// are surfaced as authored links; no nemesis BOSS is authored, so
// spawnable is false and named — a nemesis encounter is not
// invented. Presentation runner proof-blocked-runner.
// Behind cf.play.worldBossSpawns (default OFF).
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
export function worldBossRegistry() {
  return Object.values(DUNGEON_ENCOUNTERS).map((b) => ({
    id: b.id, name: b.name, baseHp: b.baseHp,
    phases: b.phases.map((p) => p.name), lockoutH: b.lockoutH,
    land: b.land ?? null,
    landNote: b.land ? null
      : "no land field authored; unassigned (Q14 for tide_colossus)" }));
}
export function bossSpawnBoard({ schedule = [], nowEpoch = null,
    windowSeconds = null } = {}) {
  const registry = new Map(worldBossRegistry()
    .map((b) => [b.id, b]));
  const refused = [], spawns = [];
  for (const entry of Array.isArray(schedule) ? schedule : []) {
    const boss = registry.get(entry?.bossId);
    if (!boss) { refused.push({ bossId: entry?.bossId ?? null,
      reason: "unknown-boss-not-in-authored-registry" }); continue; }
    if (!Number.isFinite(entry?.startsAtEpoch)) {
      refused.push({ bossId: entry.bossId,
        reason: "startsAtEpoch-required-caller-supplied" }); continue;
    }
    let state = "scheduled";
    if (Number.isFinite(nowEpoch)) {
      if (nowEpoch < entry.startsAtEpoch) state = "upcoming";
      else if (Number.isFinite(windowSeconds) && windowSeconds > 0)
        {state = nowEpoch < entry.startsAtEpoch + windowSeconds
          ? "active-window" : "window-passed";}
      else state = "started-window-unspecified";
    }
    spawns.push({ bossId: boss.id, name: boss.name,
      startsAtEpoch: entry.startsAtEpoch, state,
      windowSeconds: Number.isFinite(windowSeconds)
        ? windowSeconds : null,
      windowBasis: Number.isFinite(windowSeconds)
        ? "caller-supplied; no canon cadence/window in data"
        : "unspecified; none invented" });
  }
  spawns.sort((a, b) => a.startsAtEpoch - b.startsAtEpoch
    || a.bossId.localeCompare(b.bossId));
  return { spawns, refused,
    counts: { registryBosses: registry.size,
      scheduled: spawns.length, refused: refused.length,
      activeWindow: spawns.filter(
        (s) => s.state === "active-window").length },
    honestEmpty: spawns.length === 0,
    emptyReason: spawns.length === 0
      ? "no caller schedule supplied; no spawn invented" : null,
    runnerRender: "proof-blocked-runner" };
}
export function dawnNemesisLinks(npcs = []) {
  const links = [], seen = new Set();
  for (const npc of Array.isArray(npcs) ? npcs : [])
    {for (const rel of npc?.relationships ?? []) {
      if (rel?.type !== "ideological_nemesis" || !rel.npc_id)
        {continue;}
      const pair = [npc.id, rel.npc_id].sort();
      const key = pair.join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ pair, type: "ideological_nemesis",
        source: "content/world/superhero/npcs.json relationships",
        spawnable: false,
        note: "authored nemesis link only; no nemesis boss/encounter authored — none invented" });
    }}
  links.sort((a, b) => a.pair.join("|").localeCompare(b.pair.join("|")));
  return { links, counts: { nemesisLinks: links.length,
      spawnable: 0 },
    honestEmpty: links.length === 0,
    emptyReason: links.length === 0
      ? "no ideological_nemesis rows supplied" : null };
}
