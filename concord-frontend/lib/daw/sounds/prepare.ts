/**
 * Getting the recorded sounds a song needs ready before it plays or exports.
 *
 * `prepareNotes` loads each bank once and decodes exactly the notes that will
 * be played, so a song that uses eight piano notes never decodes the other
 * fifty. Export waits for all of it and stops with a plain message if a sound
 * can't be loaded, rather than quietly bouncing a track of silence.
 */

import type { DAWProject, DAWTrack } from '../types';
import { patternToNotes } from '../drum-steps';
import { arpeggiate } from '../beat-tools';
import type { SoundStore } from './bank';
import { effectAudio, effectIdOf } from './effects';
import { pickHit, pickNote, pieceFor } from './pick';
import { banksOf, playableRange, recordedInstrument, recordedKit } from './recorded';
import { SPARE_KIT } from './voice';

export interface PlannedNote {
  trackId: string;
  pitch: number;
  velocity: number;
  beat: number;
}

export interface ZoneRef { bank: string; index: number }

/** Every note the song can play on recorded tracks, timeline and session clips alike. */
export function plannedNotes(project: DAWProject): PlannedNote[] {
  const out: PlannedNote[] = [];
  for (const track of project.tracks) {
    if (!banksOf(track.instrumentId).length) continue;
    for (const clip of track.clips) {
      const pattern = clip.patternId ? project.drumPatterns?.[clip.patternId] : undefined;
      const len = clip.looped && clip.loopLength > 0 ? clip.loopLength : clip.lengthBeats;
      const passes = Math.min(64, Math.max(1, Math.ceil(clip.lengthBeats / Math.max(0.25, len))));
      const seen = new Set<string>();
      for (let pass = 0; pass < passes; pass++) {
        const drawn = pattern ? patternToNotes(pattern, pass) : clip.midiNotes || [];
        const notes = !pattern && clip.arp?.enabled ? arpeggiate(drawn, clip.arp, `${clip.id}:${pass}`) : drawn;
        for (const n of notes) {
          const beat = clip.startBeat + pass * len + n.startBeat;
          // Repeats of a loop land on the same takes, so one of each is enough.
          const key = `${n.pitch}:${n.velocity}:${Math.round(beat * 4) % 12}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ trackId: track.id, pitch: n.pitch, velocity: Math.max(1, Math.min(127, n.velocity || 100)), beat });
        }
      }
    }
  }
  return out;
}

/** Which recorded notes answer the given played ones. Banks must be loaded. `everyTake` adds their alternate takes. */
export function zonesFor(store: SoundStore, tracks: Map<string, DAWTrack>, notes: PlannedNote[], everyTake = false): ZoneRef[] {
  const out = new Map<string, ZoneRef>();
  const add = (bank: string, index: number) => {
    if (index < 0 || out.has(`${bank}#${index}`)) return;
    out.set(`${bank}#${index}`, { bank, index });
    if (!everyTake) return;
    const zones = store.peek(bank)?.header.zones || [];
    const z = zones[index];
    zones.forEach((o, i) => { if (o.n === z.n && o.p === z.p && (o.v || 0) === (z.v || 0)) out.set(`${bank}#${i}`, { bank, index: i }); });
  };
  for (const n of notes) {
    const track = tracks.get(n.trackId);
    const inst = recordedInstrument(track?.instrumentId);
    if (inst) {
      for (const l of inst.layers) {
        if (n.pitch < (l.lo ?? 0) || n.pitch > (l.hi ?? 127)) continue;
        const bank = store.peek(l.bank);
        if (bank) add(l.bank, pickNote(bank, n.pitch + (l.semis || 0), n.velocity, n.beat, l.strength));
      }
      continue;
    }
    const kit = recordedKit(track?.instrumentId);
    if (!kit || track?.drumPads?.[String(n.pitch)]?.sound) continue;
    for (const id of [kit.bank, SPARE_KIT]) {
      const bank = store.peek(id);
      const piece = bank ? pieceFor(bank, n.pitch) : -1;
      if (bank && piece >= 0) { add(id, pickHit(bank, piece, n.velocity, n.beat)); break; }
    }
  }
  return [...out.values()];
}

/** The banks a set of notes reads, counting the spare percussion a kit borrows. */
async function loadBanks(store: SoundStore, tracks: Map<string, DAWTrack>, notes: PlannedNote[]): Promise<void> {
  const want = new Set<string>();
  const drums = new Map<string, Set<number>>();
  for (const n of notes) {
    const track = tracks.get(n.trackId);
    const inst = recordedInstrument(track?.instrumentId);
    if (inst) {
      for (const l of inst.layers) if (n.pitch >= (l.lo ?? 0) && n.pitch <= (l.hi ?? 127)) want.add(l.bank);
      continue;
    }
    const kit = recordedKit(track?.instrumentId);
    if (!kit) continue;
    want.add(kit.bank);
    drums.set(kit.bank, (drums.get(kit.bank) || new Set()).add(n.pitch));
  }
  await Promise.all([...want].map((id) => store.load(id)));
  for (const [id, pitches] of drums) {
    const bank = store.peek(id);
    if (id !== SPARE_KIT && bank && [...pitches].some((p) => pieceFor(bank, p) < 0)) { await store.load(SPARE_KIT); break; }
  }
}

async function decodeAll(ctx: BaseAudioContext, store: SoundStore, zones: ZoneRef[], onProgress?: (done: number, total: number) => void): Promise<void> {
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < zones.length) {
      const z = zones[next++];
      const bank = store.peek(z.bank);
      if (bank) await store.decode(ctx, bank, z.index);
      onProgress?.(++done, zones.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, zones.length) }, work));
}

/** Load and decode everything the given notes need. */
export async function prepareNotes(ctx: BaseAudioContext, store: SoundStore, project: DAWProject, notes: PlannedNote[], { everyTake = false, onProgress }: { everyTake?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<ZoneRef[]> {
  if (!notes.length) return [];
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  await loadBanks(store, tracks, notes);
  const zones = zonesFor(store, tracks, notes, everyTake);
  await decodeAll(ctx, store, zones, onProgress);
  return zones;
}

/** Make an instrument or kit ready to play by hand: every note once, at an ordinary strength. */
export async function prepareToPlay(ctx: BaseAudioContext, store: SoundStore, instrumentId: string): Promise<void> {
  const inst = recordedInstrument(instrumentId);
  const kit = recordedKit(instrumentId);
  if (!inst && !kit) return;
  await Promise.all(banksOf(instrumentId).map((id) => store.load(id)));
  const track = { id: 'x', instrumentId } as unknown as DAWTrack;
  const range = inst ? playableRange(inst) : { lo: 27, hi: 87 };
  const middle = inst?.home ?? 60;
  const notes: PlannedNote[] = [];
  for (let pitch = range.lo; pitch <= range.hi; pitch++) notes.push({ trackId: 'x', pitch, velocity: 100, beat: 0 });
  // The middle of the keyboard first: that is where hands land.
  notes.sort((a, b) => Math.abs(a.pitch - middle) - Math.abs(b.pitch - middle));
  await decodeAll(ctx, store, zonesFor(store, new Map([['x', track]]), notes));
}

/** Library effects given to drum pads, by id. */
export function padEffects(project: DAWProject): string[] {
  return [...new Set(project.tracks.flatMap((t) => Object.values(t.drumPads || {}).map((pad) => effectIdOf(pad.sound))).filter((id): id is string => !!id))];
}

/** Fetch and decode the effects a song's drum pads play. */
export async function preparePads(ctx: BaseAudioContext, project: DAWProject): Promise<void> {
  await Promise.all(padEffects(project).map((id) => effectAudio(ctx, id)));
}

/** Names of the recorded sounds a song uses, for messages. */
export function recordedNames(project: DAWProject): string[] {
  return [...new Set(project.tracks.map((t) => recordedInstrument(t.instrumentId)?.name || recordedKit(t.instrumentId)?.name).filter((n): n is string => !!n))];
}
