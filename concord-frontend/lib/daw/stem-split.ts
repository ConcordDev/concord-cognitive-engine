/**
 * Split a finished song into stems and lay them out under it.
 *
 * The server does the splitting (studio.stems-split → engines/concord-stems,
 * Demucs, or Spleeter where Demucs isn't installed): it reads the song's stored WAV and writes one new audio file per
 * stem into the same project. This module is the client half: the lens calls,
 * the wait, and `applyStems`, which turns the stems into tracks that play
 * exactly the part of the file the original clip plays, so they line up with
 * it sample for sample. The original stays in the project, muted, so the
 * producer can A/B against it or bring it back.
 */
import { lensRun } from '@/lib/api/client';
import { createTrack, newId } from './project';
import { uniqueTrackName } from './track-naming';
import type { AudioAssetMeta, DAWClip, DAWProject, TrackRole } from './types';

/** One stem as the server reports it. */
export interface ServerStem {
  stem: string;
  assetId: string;
  name: string;
  role: TrackRole;
  sampleRate: number;
  channels: number;
  duration: number;
}

export interface StemJob {
  jobId: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  queuePosition?: number;
  /** What a running job is doing, and how far through it is (0 to 1). */
  stage?: 'splitting' | 'reading';
  progress?: number;
  /** Whether the song was also read for tempo, key, sections, chords and notes. */
  breakdown?: boolean;
  stems?: ServerStem[];
  reason?: string;
  detail?: string;
}

/** A stem whose audio is loaded on this device and ready to place. */
export interface PlacedStem {
  stem: string;
  name: string;
  role: TrackRole;
  meta: AudioAssetMeta;
}

export class StemSplitError extends Error {
  readonly reason: string;
  constructor(message: string, reason = 'failed') {
    super(message);
    this.name = 'StemSplitError';
    this.reason = reason;
  }
}

/** What to tell the person when a split can't run. Server detail is shown only for reasons we know. */
export function stemErrorMessage(reason: string | undefined, detail?: string | null): string {
  switch (reason) {
    case 'no_separator': return 'Stem splitting isn\'t set up on this server yet.';
    case 'too_long': return detail || 'That song is too long to split.';
    case 'busy': return 'The splitter is busy with other songs. Try again in a minute.';
    case 'quota': return 'Your studio storage is full, so the stems have nowhere to go.';
    case 'source_missing': return 'The song hasn\'t finished uploading yet. Try again once the project says Saved.';
    case 'not_found': return 'This project isn\'t saved on the server yet.';
    case 'timeout': return 'The split took too long and was stopped.';
    default: return 'The split didn\'t work this time.';
  }
}

/** What a job is doing right now, in words. */
export function stemJobLabel(j: StemJob): string {
  if (j.state !== 'running') return j.queuePosition ? `Waiting for ${j.queuePosition} other song${j.queuePosition === 1 ? '' : 's'}` : 'Starting the split';
  const pct = j.progress ? ` ${Math.round(j.progress * 100)}%` : '';
  return j.stage === 'reading' ? `Reading beat, key and chords${pct}` : `Pulling the parts apart${pct}`;
}

/** How far the whole job is, 0 to 1. Splitting is most of the work; reading comes after. */
export const stemJobFraction = (j: StemJob): number => (j.state !== 'running' ? 0 : j.stage === 'reading' ? 0.85 + 0.12 * (j.progress || 0) : 0.85 * (j.progress || 0));

async function stemsCall(action: string, input: Record<string, unknown>): Promise<StemJob> {
  const r = await lensRun<{ job: StemJob }>('studio', action, input);
  const job = r.data.result?.job;
  if (!r.data.ok || !job) {
    const reason = r.data.reason || (/not registered|unknown[_ ]action/i.test(r.data.error || '') ? 'no_separator' : 'failed');
    throw new StemSplitError(stemErrorMessage(reason, r.data.error), reason);
  }
  return job;
}

export const startStemSplit = (projectId: string, assetId: string) => stemsCall('stems-split', { projectId, assetId });
export const stemSplitStatus = (jobId: string) => stemsCall('stems-status', { jobId });

/** Start a split and wait for it, reporting each state change. Rejects with StemSplitError. */
export async function runStemSplit(
  projectId: string,
  assetId: string,
  opts: { onState?: (job: StemJob) => void; signal?: AbortSignal; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ServerStem[]> {
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  let job = await startStemSplit(projectId, assetId);
  for (;;) {
    opts.onState?.(job);
    if (job.state === 'done') {
      if (!job.stems?.length) throw new StemSplitError(stemErrorMessage('failed'), 'failed');
      return job.stems;
    }
    if (job.state === 'failed') throw new StemSplitError(stemErrorMessage(job.reason, job.detail), job.reason || 'failed');
    if (opts.signal?.aborted) throw new StemSplitError('Stopped.', 'aborted');
    await sleep(opts.pollMs ?? 2000);
    job = await stemSplitStatus(job.jobId);
  }
}

const STEM_ORDER = ['vocals', 'drums', 'bass', 'piano', 'other', 'accompaniment'];

/**
 * Put each stem on its own audio track, right under the song's track, with a
 * clip that copies the source clip's timing (start, length, offset into the
 * file, stretch, pitch, fades, gain), so everything stays in sync. The
 * song's track is muted and labelled as the original. One undoable edit.
 */
export function applyStems(p: DAWProject, sourceClipId: string, stems: PlacedStem[]): { project: DAWProject; trackIds: string[] } {
  const srcTrack = p.tracks.find((t) => t.clips.some((c) => c.id === sourceClipId));
  const src = srcTrack?.clips.find((c) => c.id === sourceClipId);
  if (!srcTrack || !src || src.type !== 'audio' || !stems.length) return { project: p, trackIds: [] };
  const ordered = [...stems].sort((a, b) => STEM_ORDER.indexOf(a.stem) - STEM_ORDER.indexOf(b.stem));
  const label = (src.name || srcTrack.name).replace(/\.[a-z0-9]+$/i, '').slice(0, 40);
  let named: Pick<DAWProject, 'tracks'> = { tracks: p.tracks };
  const added = ordered.map((s, i) => {
    const t = createTrack('audio', p.tracks.length + i, { name: uniqueTrackName(named, s.name), role: s.role });
    named = { tracks: [...named.tracks, t] };
    const { pitchEdits: _drop, ...timing } = src; // pitch edits belong to the full mix's audio
    const clip: DAWClip = { ...timing, id: newId('clip'), trackId: t.id, audioBufferId: s.meta.id, name: `${label} ${s.name}`, color: t.color };
    return { ...t, clips: [clip] };
  });
  const at = p.tracks.indexOf(srcTrack);
  const original = { ...srcTrack, mute: true, name: /original/i.test(srcTrack.name) ? srcTrack.name : uniqueTrackName({ tracks: p.tracks.filter((t) => t !== srcTrack) }, `${srcTrack.name} (original)`) };
  const tracks = [...p.tracks.slice(0, at), original, ...added, ...p.tracks.slice(at + 1)];
  const audioAssets = { ...(p.audioAssets || {}) };
  for (const s of ordered) audioAssets[s.meta.id] = s.meta;
  return { project: { ...p, tracks, audioAssets }, trackIds: added.map((t) => t.id) };
}
