/**
 * "Demons & Distractions" by Naz x Dutchy: a finished song that ships with the
 * studio already taken apart, so anyone can open a real breakdown at once. The
 * four parts are MP3s in public/sounds/songs; the full mix is their sum. They
 * are fetched again on another device instead of being uploaded with a project.
 *
 * The artists shared it to learn from and play with. It is still their song:
 * a session using it can't be published or kept as someone else's work.
 */
import { assetMeta, createAudioClip, createTrack } from './project';
import type { PcmAudio } from './render';
import { lineUp, type Part, type SongBreakdown } from './song-breakdown';
import { decoderPadding } from './sounds/bank';
import { buildTemplate } from './templates';
import type { DAWProject, TrackRole } from './types';

export const DEMO_SONG = { title: 'Demons & Distractions', by: 'Naz x Dutchy', id: 'song_demons' } as const;
const AT = '/sounds/songs/demons-distractions';
/** Length in samples at 44.1 kHz, before MP3 coding. */
const FRAMES = 6092928;
const RATE = 44100;
const PARTS: Array<{ part: Part; name: string; role: TrackRole }> = [
  { part: 'vocals', name: 'Vocals', role: 'vocal' },
  { part: 'drums', name: 'Drums', role: 'drums' },
  { part: 'bass', name: 'Bass', role: 'bass' },
  { part: 'other', name: 'Music', role: 'other' },
];
const PREFIX = 'demo-song:';
const partId = (part: Part) => `${DEMO_SONG.id}_${part}`;

export const isDemoSongAudio = (stockId: string | undefined): boolean => !!stockId?.startsWith(PREFIX);

/** Whether any clip or sampler in the song plays the demo song's audio. */
export function usesDemoSong(p: DAWProject): boolean {
  const theirs = (id: string | null | undefined) => !!id && isDemoSongAudio(p.audioAssets?.[id]?.stockId);
  return p.tracks.some((t) => theirs(t.sampleId) || t.clips.some((c) => theirs(c.audioBufferId)));
}

let breakdown: Promise<SongBreakdown> | null = null;
export function demoBreakdown(): Promise<SongBreakdown> {
  if (!breakdown) {
    breakdown = fetch(`${AT}/breakdown.json`).then((r) => {
      if (!r.ok) throw new Error(`The breakdown did not load (${r.status}).`);
      return r.json() as Promise<SongBreakdown>;
    });
    breakdown.catch(() => { breakdown = null; });
  }
  return breakdown;
}

let parts: { rate: number; all: Promise<Map<Part, PcmAudio>> } | null = null;
function loadParts(ctx: BaseAudioContext): Promise<Map<Part, PcmAudio>> {
  if (parts?.rate === ctx.sampleRate) return parts.all;
  const all = (async () => {
    const pad = await decoderPadding(ctx).catch(() => 0);
    return new Map(await Promise.all(PARTS.map(async ({ part }): Promise<[Part, PcmAudio]> => {
      const res = await fetch(`${AT}/${part}.mp3`);
      if (!res.ok) throw new Error(`The song did not load (${res.status}).`);
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      const lead = Math.round(pad * buf.sampleRate);
      const len = Math.round((FRAMES / RATE) * buf.sampleRate);
      const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => {
        const out = new Float32Array(len);
        out.set(buf.getChannelData(i).subarray(lead, lead + len));
        return out;
      });
      return [part, { channels, sampleRate: buf.sampleRate }];
    })));
  })();
  const mine = { rate: ctx.sampleRate, all };
  parts = mine;
  // These are big: hold them only while a session is being put together.
  const drop = () => { if (parts === mine) parts = null; };
  all.then(() => setTimeout(drop, 10_000), drop);
  return all;
}

/** One part of the song, or the whole mix, by the id its asset remembers. Yours to change. */
export async function demoSongAudio(ctx: BaseAudioContext, stockId: string): Promise<PcmAudio | null> {
  const which = stockId.slice(PREFIX.length);
  const all = await loadParts(ctx);
  if (which !== 'mix') {
    const one = all.get(which as Part);
    return one ? { channels: one.channels.map((c) => c.slice()), sampleRate: one.sampleRate } : null;
  }
  const [first, ...rest] = [...all.values()];
  const channels = first.channels.map((c, i) => {
    const sum = c.slice();
    for (const s of rest) { const x = s.channels[i] || s.channels[0]; for (let k = 0; k < sum.length; k++) sum[k] += x[k]; }
    return sum;
  });
  return { channels, sampleRate: first.sampleRate };
}

/** A new session holding the song, muted, with its parts under it on the song's own bars. */
export async function openDemoSong(ctx: BaseAudioContext): Promise<{ project: DAWProject; audio: Map<string, PcmAudio> }> {
  const b = await demoBreakdown();
  const base = buildTemplate('empty');
  const audio = new Map<string, PcmAudio>();
  const project: DAWProject = { ...base, title: DEMO_SONG.title, tracks: [], audioAssets: {} };
  const rows = [{ which: 'mix', id: DEMO_SONG.id as string, name: `${DEMO_SONG.title} (original)`, role: 'other' as TrackRole }, ...PARTS.map((p) => ({ which: p.part as string, id: partId(p.part), name: p.name, role: p.role }))];
  for (const [i, r] of rows.entries()) {
    const stockId = `${PREFIX}${r.which}`;
    const pcm = (await demoSongAudio(ctx, stockId))!;
    audio.set(r.id, pcm);
    const label = r.which === 'mix' ? DEMO_SONG.title : `${DEMO_SONG.title} ${r.name}`;
    project.audioAssets![r.id] = { ...assetMeta(r.id, label, pcm.channels, pcm.sampleRate), stockId, ...(r.which === 'mix' ? {} : { stem: r.which, stemOf: DEMO_SONG.id }) };
    const t = createTrack('audio', i, { name: r.name, role: r.role });
    project.tracks.push({ ...t, mute: r.which === 'mix', clips: [{ ...createAudioClip(t, 0, 4, r.id, label) }] });
  }
  return { project: lineUp(project, b), audio };
}
