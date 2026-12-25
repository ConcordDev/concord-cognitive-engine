// server/lib/studio-sounds.js
//
// The studio's sound library as an agent sees it, and the short list of sounds
// waiting to go into a song. The songs themselves are arranged in the browser,
// so an agent's pick waits on the project until the studio places it with the
// same code a person's click runs, then confirms it was saved.
// studio-sounds.json is written by concord-frontend/tests/lib/studio-sound-catalog.test.ts.

import crypto from "node:crypto";
import { createRequire } from "node:module";

export const MAX_WAITING = 24;
const MAX_NOTES = 512;
const KINDS = ["instrument", "kit", "groove", "part", "effect"];

const list = createRequire(import.meta.url)("./studio-sounds.json");
const byId = new Map(list.map((s) => [s.id, s]));

export const findSound = (id) => byId.get(String(id || "")) || null;

/** Sounds whose words match, closest first: the name counts most, then tags, then the description. */
export function browseSounds({ query = "", kind = "", limit = 40 } = {}) {
  const words = String(query).toLowerCase().split(/[^a-z0-9#&-]+/).filter(Boolean);
  const want = KINDS.includes(kind) ? kind : "";
  const score = (s) => {
    let total = 0;
    for (const w of words) {
      // "drums" should find "drum" and the other way round.
      const stem = w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
      const hit = (text, worth) => (String(text || "").toLowerCase().includes(stem) ? worth : 0);
      const best = Math.max(hit(s.name, 5), hit(s.group, 3), hit(s.tags, 3), hit(s.about, 1));
      if (!best) {return 0;}
      total += best;
    }
    return total;
  };
  const found = list
    .filter((s) => !want || s.kind === want)
    .map((s, i) => ({ s, i, n: words.length ? score(s) : 1 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i);
  const most = Math.max(1, Math.min(100, Math.floor(Number(limit)) || 40));
  const kinds = Object.fromEntries(KINDS.map((k) => [k, found.filter((x) => x.s.kind === k).length]));
  return { sounds: found.slice(0, most).map((x) => x.s), total: found.length, kinds };
}

const number = (v, fallback) => (v === undefined || v === null || v === "" ? fallback : Number(v));

/** Read one request to add a sound. Returns { item } or { error } in plain words. */
export function readAddition(params = {}) {
  const sound = byId.get(String(params.sound || ""));
  if (!sound) {return { error: "That sound is not in the library. Use sounds-browse and pass one of its ids." };}
  const bar = number(params.bar, 1);
  if (!Number.isInteger(bar) || bar < 1 || bar > 999) {return { error: "bar is a whole number from 1." };}
  const bars = number(params.bars, null);
  if (bars !== null && (!Number.isInteger(bars) || bars < 1 || bars > 256)) {return { error: "bars is a whole number from 1 to 256." };}
  const item = { id: `add_${crypto.randomUUID().slice(0, 12)}`, sound: sound.id, kind: sound.kind, name: sound.name, bar, ...(bars ? { bars } : {}) };
  if (params.notes !== undefined && params.notes !== null) {
    if (sound.kind !== "instrument" && sound.kind !== "kit") {return { error: "Only an instrument or a drum kit takes notes." };}
    if (!Array.isArray(params.notes) || !params.notes.length || params.notes.length > MAX_NOTES) {return { error: `notes is a list of 1 to ${MAX_NOTES}.` };}
    const notes = [];
    for (const n of params.notes) {
      const pitch = Number(n?.pitch);
      const start = Number(n?.start);
      const length = number(n?.length, 1);
      const velocity = number(n?.velocity, 100);
      const fine = Number.isInteger(pitch) && pitch >= 0 && pitch <= 127 && start >= 0 && start <= 4096 && length > 0 && length <= 256 && velocity >= 1 && velocity <= 127;
      if (!fine) {return { error: "Each note needs pitch (0 to 127, 60 is middle C) and start in beats from the bar, and can have length in beats and velocity (1 to 127)." };}
      notes.push({ pitch, start, length, velocity: Math.round(velocity) });
    }
    item.notes = notes;
  }
  return { item };
}
