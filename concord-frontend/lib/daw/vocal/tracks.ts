/**
 * The vocal tools applied to a track. Each one makes new recordings the same
 * length as the ones they came from and points the track at them, so timing,
 * edits, saving and export need no special handling, and the original is
 * always one step back.
 */

import type { AudioAssetMeta, DAWClip, DAWProject, DAWTrack } from '../types';
import { assetMeta, newId } from '../project';
import { projectTempoPoints, secondsBetween } from '../tempo-map';
import { dryTrackProject, renderProject, type PcmAudio } from '../render';
import type { CleanReport, CleanSettings } from './clean';
import type { TimeMap } from './align';
import { mixDown } from './align';
import { runVocalJob, type RunVocalJob } from './jobs';

export interface MadeAudio { id: string; name: string; pcm: PcmAudio }

export interface VocalTools {
  signal?: AbortSignal;
  onProgress?: (label: string, fraction: number) => void;
  run?: RunVocalJob;
  render?: typeof renderProject;
}

/** Thrown for things the person can fix; the message is shown as written. */
export class VocalToolError extends Error {}

type Meta = AudioAssetMeta;
const metaOf = (p: DAWProject, id: string): Meta | undefined => p.audioAssets?.[id];

export function vocalSources(track: DAWTrack): string[] {
  const ids = [...track.clips.map((c) => (c.type === 'audio' ? c.audioBufferId : undefined)), ...(track.takes || []).map((t) => t.audioBufferId)];
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** The recording this one was made from, as far back as it is still here. */
export function originalOf(p: DAWProject, id: string): string {
  let at = id;
  for (let n = 0; n < 8; n++) {
    const from = metaOf(p, at)?.madeFrom;
    if (!from || !metaOf(p, from)) break;
    at = from;
  }
  return at;
}

function pointTrack(p: DAWProject, trackId: string, to: (id: string, clipId?: string) => string): DAWProject {
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.id !== trackId ? t : {
      ...t,
      clips: t.clips.map((c) => (c.type === 'audio' && c.audioBufferId ? { ...c, audioBufferId: to(c.audioBufferId, c.id) } : c)),
      ...(t.takes ? { takes: t.takes.map((k) => ({ ...k, audioBufferId: to(k.audioBufferId) })) } : {}),
    })),
  };
}

/** Forget recordings the vocal tools made that nothing plays or builds on any more. */
function dropUnused(p: DAWProject): DAWProject {
  const used = new Set(p.tracks.flatMap(vocalSources));
  for (const t of p.tracks) for (const c of t.clips) if (c.audioBufferId) used.add(c.audioBufferId);
  const queue = [...used];
  while (queue.length) {
    const from = metaOf(p, queue.pop() as string)?.madeFrom;
    if (from && !used.has(from)) { used.add(from); queue.push(from); }
  }
  const kept = Object.entries(p.audioAssets || {}).filter(([id, m]) => !m.madeBy || used.has(id));
  return { ...p, audioAssets: Object.fromEntries(kept) };
}

const describe = (m: MadeAudio, from: string, by: NonNullable<Meta['madeBy']>): Meta => ({
  ...assetMeta(m.id, m.name, m.pcm.channels, m.pcm.sampleRate), madeFrom: from, madeBy: by,
});

function audioTrack(p: DAWProject, trackId: string): DAWTrack {
  const track = p.tracks.find((t) => t.id === trackId);
  if (!track || track.type !== 'audio') throw new VocalToolError('Pick a recorded vocal track first.');
  return track;
}

export function hasMadeAudio(p: DAWProject, track: DAWTrack): boolean {
  return vocalSources(track).some((id) => originalOf(p, id) !== id);
}

/** Put the first recordings back. Tuning and effects stay as they are. */
export function putBack(p: DAWProject, trackId: string): DAWProject {
  return dropUnused(pointTrack(p, trackId, (id) => originalOf(p, id)));
}

export interface CleanedTrack { project: DAWProject; made: MadeAudio[]; reports: CleanReport[] }

export async function cleanTrack(p: DAWProject, trackId: string, audio: Map<string, PcmAudio>, settings: CleanSettings, tools: VocalTools = {}): Promise<CleanedTrack> {
  const track = audioTrack(p, trackId);
  const run = tools.run ?? runVocalJob;
  // Cleaning again starts over from what was cleaned, never from the cleaned copy.
  const from = new Map(vocalSources(track).map((id) => {
    const m = metaOf(p, id);
    return [id, m?.madeBy === 'clean' && m.madeFrom && audio.has(m.madeFrom) ? m.madeFrom : id];
  }));
  const todo = [...new Set(from.values())].filter((id) => audio.get(id)?.channels[0]?.length);
  if (!todo.length) throw new VocalToolError('Record or drop a vocal on this track first.');
  const made: MadeAudio[] = [];
  const reports: CleanReport[] = [];
  const swap = new Map<string, string>();
  const metas: Record<string, Meta> = {};
  for (let i = 0; i < todo.length; i++) {
    const pcm = audio.get(todo[i]) as PcmAudio;
    const r = await run({ kind: 'clean', channels: pcm.channels, sampleRate: pcm.sampleRate, settings }, {
      signal: tools.signal,
      onProgress: (f) => tools.onProgress?.('Cleaning up the take', (i + f) / todo.length),
    });
    const item = { id: newId('aud'), name: `${metaOf(p, todo[i])?.name || track.name} (clean)`, pcm: { channels: r.channels, sampleRate: pcm.sampleRate } };
    made.push(item);
    reports.push(r.report);
    swap.set(todo[i], item.id);
    metas[item.id] = describe(item, todo[i], 'clean');
  }
  const next = pointTrack({ ...p, audioAssets: { ...(p.audioAssets || {}), ...metas } }, trackId, (id) => swap.get(from.get(id) ?? id) ?? id);
  return { project: dropUnused(next), made, reports };
}

/** Clips that play the recording straight, so a second of sound is a second of the file. */
export function playsStraight(c: DAWClip): boolean {
  return !c.reversed && (c.timeStretch || 1) === 1 && !c.pitch && !c.pitchEdits && !c.regionEdits?.length && !(c.looped && c.loopLength < c.lengthBeats - 1e-6);
}

export interface LinedUpTrack { project: DAWProject; made: MadeAudio[]; before: { averageMs: number; worstMs: number }; after: { averageMs: number; worstMs: number }; clips: number; skipped: number; different: number }

/** Below this the two takes aren't the same line, and pulling one onto the other would only smear it. */
export const SAME_LINE = 0.4;

export async function lineUpTrack(p: DAWProject, leadId: string, doubleId: string, audio: Map<string, PcmAudio>, tight = 1, tools: VocalTools = {}): Promise<LinedUpTrack> {
  const double = audioTrack(p, doubleId);
  if (leadId === doubleId) throw new VocalToolError('Pick a different track as the lead.');
  audioTrack(p, leadId);
  if (double.comp?.length) throw new VocalToolError('Flatten the comp on this track first, then line it up.');
  const run = tools.run ?? runVocalJob;
  const render = tools.render ?? renderProject;
  const map = projectTempoPoints(p);
  const leadOnly = dryTrackProject(p, leadId);
  leadOnly.tracks = leadOnly.tracks.map((t) => (t.id === leadId ? { ...t, mute: false, volume: 0, pan: 0, duck: undefined, automationLanes: [] } : { ...t, solo: false }));
  leadOnly.masterBus = { ...leadOnly.masterBus, inserts: [], volume: 0 };
  const clips = double.clips.filter((c) => c.type === 'audio' && c.audioBufferId && audio.has(c.audioBufferId));
  if (!clips.length) throw new VocalToolError('There is no recording on this track to line up.');

  const metas: Record<string, Meta> = {};
  const swap = new Map<string, string>();
  /** One new recording can hold several clips, as long as they use different parts of it. */
  const pages: Array<{ from: string; item: MadeAudio; spans: Array<[number, number]> }> = [];
  const maps: Array<{ before: TimeMap; after: TimeMap }> = [];
  let skipped = 0;
  let different = 0;
  for (let n = 0; n < clips.length; n++) {
    const clip = clips[n];
    if (!playsStraight(clip)) { skipped++; continue; }
    const m = metaOf(p, clip.audioBufferId as string);
    const from = m?.madeBy === 'lineUp' && m.madeFrom && audio.has(m.madeFrom) ? m.madeFrom : clip.audioBufferId as string;
    const pcm = audio.get(from) as PcmAudio;
    const sr = pcm.sampleRate;
    const seconds = secondsBetween(map, clip.startBeat, clip.startBeat + clip.lengthBeats);
    const a = Math.max(0, Math.round((clip.offset || 0) * sr));
    const b = Math.min(pcm.channels[0].length, a + Math.round(seconds * sr));
    if (b - a < sr * 0.4) { skipped++; continue; }
    tools.onProgress?.('Lining up the double', n / clips.length);
    const lead = await render(leadOnly, audio, { sampleRate: sr, startBeat: clip.startBeat, endBeat: clip.startBeat + clip.lengthBeats, tailSec: 0.1, keepSpan: true, onlyTrackIds: [leadId], bypassMastering: true, signal: tools.signal });
    const r = await run({ kind: 'lineUp', lead: mixDown(lead.channels), channels: pcm.channels.map((c) => c.slice(a, b)), sampleRate: sr, tight }, { signal: tools.signal });
    if (!r || r.before.alike < SAME_LINE) { different++; continue; }
    maps.push(r);
    let page = pages.find((q) => q.from === from && q.spans.every(([x, y]) => b <= x || a >= y));
    if (!page) {
      page = { from, spans: [], item: { id: newId('aud'), name: `${metaOf(p, from)?.name || double.name} (lined up)`, pcm: { sampleRate: sr, channels: pcm.channels.map((c) => c.slice()) } } };
      pages.push(page);
    }
    page.spans.push([a, b]);
    r.channels.forEach((c, i) => page.item.pcm.channels[i].set(c, a));
    swap.set(clip.id, page.item.id);
  }
  if (!maps.length) {
    throw new VocalToolError(different
      ? 'These two takes don’t sound like the same line, so nothing was moved.'
      : 'These clips are stretched, pitched or reversed, so they can’t be lined up. Set them back to normal first.');
  }
  for (const q of pages) metas[q.item.id] = describe(q.item, q.from, 'lineUp');
  const mean = (pick: (m: { before: TimeMap; after: TimeMap }) => number) => maps.reduce((s, m) => s + pick(m), 0) / maps.length;
  const next = pointTrack({ ...p, audioAssets: { ...(p.audioAssets || {}), ...metas } }, doubleId, (id, clipId) => (clipId && swap.get(clipId)) || id);
  return {
    project: dropUnused(next),
    made: pages.map((q) => q.item),
    before: { averageMs: mean((m) => m.before.averageMs), worstMs: Math.max(...maps.map((m) => m.before.worstMs)) },
    after: { averageMs: mean((m) => m.after.averageMs), worstMs: Math.max(...maps.map((m) => m.after.worstMs)) },
    clips: maps.length,
    skipped,
    different,
  };
}

export interface DoubledTrack { project: DAWProject; made: MadeAudio[]; trackIds: string[] }

/** Two quiet extra passes of the same voice, left and right, on tracks of their own. */
export async function doubleTrack(p: DAWProject, trackId: string, audio: Map<string, PcmAudio>, tools: VocalTools = {}): Promise<DoubledTrack> {
  const track = audioTrack(p, trackId);
  if (track.comp?.length) throw new VocalToolError('Flatten the comp on this track first, then make doubles from it.');
  const run = tools.run ?? runVocalJob;
  const sources = [...new Set(track.clips.flatMap((c) => (c.type === 'audio' && c.audioBufferId && audio.has(c.audioBufferId) ? [c.audioBufferId] : [])))];
  if (!sources.length) throw new VocalToolError('Record or drop a vocal on this track first.');
  // Pressing it again replaces the pair instead of stacking another.
  const old = p.tracks.filter((t) => t.doubleOf === trackId).map((t) => t.id);
  const made: MadeAudio[] = [];
  const metas: Record<string, Meta> = {};
  const added: DAWTrack[] = [];
  for (const side of [-1, 1] as const) {
    const swap = new Map<string, string>();
    for (let i = 0; i < sources.length; i++) {
      tools.onProgress?.('Singing the doubles', ((side < 0 ? 0 : 1) + i / sources.length) / 2);
      const pcm = audio.get(sources[i]) as PcmAudio;
      const channels = await run({ kind: 'double', channels: [mixDown(pcm.channels)], sampleRate: pcm.sampleRate, side }, { signal: tools.signal });
      const item = { id: newId('aud'), name: `${metaOf(p, sources[i])?.name || track.name} (double ${side < 0 ? 'left' : 'right'})`, pcm: { channels, sampleRate: pcm.sampleRate } };
      made.push(item);
      metas[item.id] = describe(item, sources[i], 'double');
      swap.set(sources[i], item.id);
    }
    const id = newId('trk');
    added.push({
      ...track,
      id,
      name: `${track.name} double ${side < 0 ? 'L' : 'R'}`,
      doubleOf: trackId,
      pan: side * 0.75,
      volume: (track.volume || 0) - 11,
      solo: false,
      armed: false,
      takes: undefined,
      comp: undefined,
      automationLanes: [],
      effectChain: track.effectChain.map((e) => ({ ...e, id: newId('fx') })),
      clips: track.clips.filter((c) => c.audioBufferId && swap.has(c.audioBufferId)).map((c) => ({ ...c, id: newId('clip'), trackId: id, slot: undefined, audioBufferId: swap.get(c.audioBufferId as string) })),
    });
  }
  const rest = p.tracks.filter((t) => !old.includes(t.id));
  const at = rest.findIndex((t) => t.id === trackId) + 1;
  const next = { ...p, tracks: [...rest.slice(0, at), ...added, ...rest.slice(at)], audioAssets: { ...(p.audioAssets || {}), ...metas } };
  return { project: dropUnused(next), made, trackIds: added.map((t) => t.id) };
}

const changedTracks = (next: DAWProject, from: DAWProject) => next.tracks.filter((t) => from.tracks.find((q) => q.id === t.id) !== t);

/** True when the tracks a tool worked on are still as it found them. */
export function canApplyMade(now: DAWProject, next: DAWProject, from: DAWProject): boolean {
  return changedTracks(next, from).every((t) => {
    const was = from.tracks.find((q) => q.id === t.id);
    return was ? now.tracks.find((q) => q.id === t.id) === was : true;
  });
}

/** Bring only what the tool changed into the song as it is now, so edits made elsewhere while it worked are kept. */
export function applyMade(now: DAWProject, next: DAWProject, from: DAWProject): DAWProject {
  const changed = new Map(changedTracks(next, from).map((t) => [t.id, t]));
  const removed = new Set(from.tracks.filter((t) => !next.tracks.some((q) => q.id === t.id)).map((t) => t.id));
  const tracks = now.tracks.filter((t) => !removed.has(t.id)).map((t) => changed.get(t.id) ?? t);
  for (const t of next.tracks) {
    if (tracks.some((q) => q.id === t.id) || !changed.has(t.id)) continue;
    const before = next.tracks[next.tracks.indexOf(t) - 1];
    tracks.splice(tracks.findIndex((q) => q.id === before?.id) + 1 || tracks.length, 0, t);
  }
  const added = Object.fromEntries(Object.entries(next.audioAssets || {}).filter(([id]) => !from.audioAssets?.[id]));
  return dropUnused({
    ...now,
    tracks,
    audioAssets: { ...(now.audioAssets || {}), ...added },
    ...(next.key !== from.key ? { key: next.key } : {}),
    ...(next.scale !== from.scale ? { scale: next.scale } : {}),
  });
}
