
// AU-01 music sourcing (no fake score). Tooling only: a sourcing
// registry row is validated for licence class via
// classifyProvenance; only tradeable rows clear, and even cleared
// rows stay HELD while Q20 (Ramaj: music sourcing) is undecided.
// Nothing is downloaded, no score/composer/track is invented or
// claimed. Existing in-tree rows classify honestly: hub
// tracks/coastal-loop.json is a racing circuit, not music; UI
// cues (AU-P05) carry asset null. Behind cf.audio.musicSourcing
// (default OFF).
import { classifyProvenance } from "./asset-license-gate.js";
export const MUSIC_Q20_GATE = Object.freeze({ decided: false,
  gate: "Q20 Ramaj: music sourcing undecided",
  effect: "registry + validation only; acquisition held, no download" });
export function classifyMusicRow(row) {
  if (!row?.id) return { ok: false, reason: "missing-row-id" };
  if (row.kind && row.kind !== "music")
    {return { ok: true, id: row.id, classification: "not-music",
      kind: row.kind, cleared: false,
      note: "existing row is not a music asset; not relabelled" };}
  const c = classifyProvenance({ meta: row.meta ?? {},
    data: row.data ?? {} });
  return { ok: true, id: row.id, classification: "music-row",
    licenseClass: c.licenseClass,
    cleared: c.licenseClass === "tradeable",
    held: true, heldReason: MUSIC_Q20_GATE.gate,
    downloaded: false, scoreClaimed: false };
}
export function musicSourcingRegistry(rows = []) {
  const classified = rows.map(classifyMusicRow);
  return { rows: classified, gate: MUSIC_Q20_GATE,
    counts: { rows: classified.length,
      cleared: classified.filter((r) => r.cleared).length,
      notMusic: classified.filter((r) => r.classification === "not-music").length,
      refused: classified.filter((r) => !r.ok).length },
    downloads: 0, fakeScore: false,
    empty: classified.length === 0,
    emptyReason: classified.length === 0
      ? "no music sourcing rows; honest-empty, no score invented" : null };
}
