
// AD-A29 dungeon hold flow (per land). Registry reality: the two
// authored encounters (dungeon-instance DUNGEON_ENCOUNTERS) carry
// NO land field, so every land's dungeon list is honest-empty and
// the encounters are named unassigned — none is placed in a land
// by guess. The hold flow itself is a pure server state machine:
// idle -> holding -> (wave cleared)* -> complete | failed. Wave
// count is caller/authored-supplied and required (no canon wave
// count in tree; none invented). Loot lives in a SY-G08 container
// (caller capacity) and is claimable only after complete, via the
// atomic G08 transfer. Behind cf.play.dungeonHold (default OFF).
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
import { createContainer, transfer, containerView }
  from "./concordia-containers.js";
export function landDungeonRegistry(landIds = [],
    encounters = DUNGEON_ENCOUNTERS) {
  const all = Object.values(encounters ?? {});
  const lands = (landIds ?? []).map((land) => {
    const dungeons = all.filter((e) => e.land === land)
      .map((e) => e.id);
    return { land, dungeons, honestEmpty: dungeons.length === 0,
      missing: dungeons.length ? null
        : "no authored dungeon carries this land; none assigned by guess" };
  });
  return { lands,
    unassignedEncounters: all.filter((e) => !e.land).map((e) => e.id),
    counts: { lands: lands.length,
      landsWithDungeons: lands.filter((l) => l.dungeons.length).length,
      authoredEncounters: all.length } };
}
export function createHold({ dungeonId, waves, lootCapacity,
    lootRows = [] } = {}) {
  if (!dungeonId) return { ok: false, reason: "missing-dungeon-id" };
  if (!Number.isInteger(waves) || waves <= 0)
    {return { ok: false, reason: "waves-required",
      note: "no canon wave count in tree; caller/authored supplies it" };}
  const loot = createContainer({ id: `${dungeonId}:loot`,
    capacity: lootCapacity, rows: lootRows });
  if (!loot.ok) return loot;
  return { ok: true, hold: { dungeonId, status: "idle",
    wavesTotal: waves, wavesCleared: 0, loot: loot.container } };
}
export function holdEvent(hold, event) {
  if (!hold) return { ok: false, reason: "no-hold" };
  const from = hold.status;
  if (event === "start" && from === "idle") hold.status = "holding";
  else if (event === "waveCleared" && from === "holding") {
    hold.wavesCleared++;
    if (hold.wavesCleared >= hold.wavesTotal) hold.status = "complete";
  } else if (event === "partyWipe" &&
      (from === "holding" || from === "idle")) hold.status = "failed";
  else {return { ok: false, reason: `illegal ${from} + ${event}`,
    status: from };}
  return { ok: true, status: hold.status,
    wavesCleared: hold.wavesCleared, wavesTotal: hold.wavesTotal };
}
export function claimHoldLoot(hold, playerContainer,
    { itemId, quantity = 1 } = {}) {
  if (!hold || hold.status !== "complete")
    {return { ok: false, reason: "loot-locked-until-complete",
      status: hold?.status ?? null };}
  const r = transfer(hold.loot, playerContainer, { itemId, quantity });
  return r.ok ? { ...r, loot: containerView(hold.loot) } : r;
}
