
// CI-13 minigames. Registry from REAL code in tree, audited:
// sport-minigames.js MINIGAMES packs (shot_timing, pitch_meter,
// pass_power, punch_stick), minigame-resolvers.js (fishing,
// photograph, karaoke, mahjong), minigames/basketball.js +
// racing.js (DB match/race state). Scoring is deterministic:
// sport packs via real scoreInput; resolver games via their real
// resolve functions on caller inputs. Sparks entry exists only
// where an existing record states a fee — none of the audited
// code charges entry, so entrySparks is null (no fee invented),
// ccMoved 0. Behind cf.city.minigames (default OFF).
import { MINIGAMES, scoreInput, isMinigame }
  from "./sport-minigames.js";
import { resolveFishing, resolvePhotograph, resolveKaraoke,
  resolveMahjongHand } from "./minigame-resolvers.js";
const RESOLVERS = Object.freeze({ fishing: resolveFishing,
  photograph: resolvePhotograph, karaoke: resolveKaraoke,
  mahjong: resolveMahjongHand });
const MATCH_GAMES = Object.freeze(["basketball", "racing"]);
export function minigameRegistry() {
  const rows = [
    ...Object.entries(MINIGAMES).map(([id, m]) => ({ id,
      kind: "sport-pack", sport: m.sport, input: m.input,
      source: "server/lib/sport-minigames.js",
      entrySparks: null, ccMoved: 0 })),
    ...Object.keys(RESOLVERS).map((id) => ({ id, kind: "resolver",
      source: "server/lib/minigame-resolvers.js",
      entrySparks: null, ccMoved: 0 })),
    ...MATCH_GAMES.map((id) => ({ id, kind: "match-state",
      source: `server/lib/minigames/${id}.js`,
      entrySparks: null, ccMoved: 0 })) ];
  return { rows, counts: { total: rows.length,
      sportPacks: Object.keys(MINIGAMES).length,
      resolvers: Object.keys(RESOLVERS).length,
      matchGames: MATCH_GAMES.length },
    entryNote: "no audited minigame charges entry; Sparks entry only from an existing record, none invented",
    ccMoved: 0 };
}
export function scoreMinigame(id, input = {}) {
  if (isMinigame(id))
    {return { ok: true, id, kind: "sport-pack",
      score: scoreInput(id, input), deterministic: true, ccMoved: 0 };}
  if (RESOLVERS[id]) {
    const r = RESOLVERS[id](input);
    return { ok: r?.ok !== false, id, kind: "resolver",
      score: Number.isFinite(r?.score) ? r.score : null,
      result: r, deterministic: true, ccMoved: 0 };
  }
  if (MATCH_GAMES.includes(id))
    {return { ok: false, id, kind: "match-state",
      reason: "match/race state lives in its DB substrate; no stateless score invented" };}
  return { ok: false, id: id ?? null, reason: "unknown-minigame-refused" };
}
