/** Which recorded note answers a played one. Pure, so live playback and export always agree. */

import type { Bank, BankZone } from './bank';

/** Velocity where each louder strength takes over. */
const SPLITS: Record<number, number[]> = { 1: [], 2: [84], 3: [56, 104], 4: [44, 78, 108] };

export function strengthFor(velocity: number, layers: number): number {
  const n = Math.max(1, layers);
  const splits = SPLITS[n];
  if (splits) return splits.filter((s) => velocity > s).length;
  return Math.max(0, Math.min(n - 1, Math.floor((Math.max(1, velocity) - 1) / (127 / n))));
}

/** The same beat and note always choose the same take. */
export function takeFor(beat: number, pitch: number, takes: number): number {
  if (takes <= 1) return 0;
  // Neighbouring hits alternate: count sixteenths, offset by the note.
  const step = Math.round(beat * 4);
  return (((step + pitch) % takes) + takes) % takes;
}

const best = <T>(list: T[], score: (x: T) => number): T | undefined => {
  let out: T | undefined;
  let min = Infinity;
  for (const x of list) { const s = score(x); if (s < min) { min = s; out = x; } }
  return out;
};

/** Index of the zone for a note, or -1. `strength` pins one recorded layer. */
export function pickNote(bank: Bank, pitch: number, velocity: number, beat: number, strength?: number): number {
  const zones = bank.header.zones;
  const layers = bank.header.layers || 1;
  const want = Math.min(layers - 1, strength ?? strengthFor(velocity, layers));
  const here = zones.filter((z) => (z.v || 0) === want);
  const near = best(here.length ? here : zones, (z) => {
    const d = pitch - (z.n ?? 60);
    // A note stretched down keeps its body better than one stretched up, by a hair.
    return Math.abs(d) + (d > 0 ? 0.25 : 0);
  });
  if (!near) return -1;
  const takes = here.filter((z) => z.n === near.n);
  const pick = takes.find((z) => (z.t || 0) === takeFor(beat, pitch, takes.length)) || near;
  return zones.indexOf(pick);
}

/** The kit piece that answers a drum note, or -1. */
export function pieceFor(bank: Bank, pitch: number): number {
  return (bank.header.pieces || []).findIndex((p) => p.gm.includes(pitch));
}

export function pickHit(bank: Bank, piece: number, velocity: number, beat: number): number {
  const zones = bank.header.zones;
  const here = zones.filter((z) => z.p === piece);
  if (!here.length) return -1;
  const layers = Math.max(...here.map((z) => z.v || 0)) + 1;
  const want = strengthFor(velocity, layers);
  const layer = here.filter((z) => (z.v || 0) === want);
  const list = layer.length ? layer : here;
  const pick = list.find((z) => (z.t || 0) === takeFor(beat, piece, list.length)) || list[0];
  return zones.indexOf(pick);
}

/** A stand-in while the right note is still decoding: the nearest one that is ready. */
export function nearestReady(bank: Bank, target: BankZone, ready: (index: number) => boolean): number {
  let out = -1;
  let min = Infinity;
  bank.header.zones.forEach((z, i) => {
    if (z.p !== target.p || !ready(i)) return;
    const d = Math.abs((z.n || 0) - (target.n || 0)) + Math.abs((z.v || 0) - (target.v || 0)) * 3;
    if (d < min && d <= 14) { min = d; out = i; }
  });
  return out;
}
