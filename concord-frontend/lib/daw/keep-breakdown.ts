/**
 * Keep a song breakdown as DTUs.
 *
 * After a song is split (see stem-split.ts) the project holds the song and its
 * stems as audio files. "Keep" turns them into private DTUs the person owns:
 *
 *   song DTU (kind "song")
 *     └─ one stem DTU per part (kind "stem"), lineage → the song
 *   session DTU (kind "studio_project"), lineage → the song and every stem
 *
 * Each audio DTU points at the file already stored for this project
 * (/api/studio/audio/<project>/<asset>), so nothing is copied and the studio's
 * library lists the stems for use in other projects. Everything is private,
 * with citations, feed sharing, marketplace listing and AI training off.
 * Nothing is published.
 *
 * Song and stem DTUs are made once; their ids are written onto the asset
 * metadata, so keeping again only adds a new session DTU (a snapshot of the
 * session as it is now) and reuses the song and stems.
 */
import { lensRun } from '@/lib/api/client';
import type { AudioAssetMeta, DAWProject } from './types';

export interface LensCall {
  domain: string;
  action: string;
  input: Record<string, unknown>;
}

type Run = (domain: string, action: string, input: Record<string, unknown>) => Promise<{ data: { ok?: boolean; result?: unknown; error?: string; message?: string } }>;

export interface Breakdown {
  song: AudioAssetMeta;
  stems: AudioAssetMeta[];
}

const STEM_ORDER = ['vocals', 'drums', 'bass', 'piano', 'other', 'accompaniment'];
const ID_RE = /^[A-Za-z0-9_.:-]{1,96}$/;

const PRIVATE = {
  visibility: 'private',
  consent: { publishToMarketplace: false, shareToFeed: false, allowCitations: false, allowAiTraining: false },
} as const;

function clean(s: unknown, max: number): string {
  return String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Songs in this project that have stems split from them, with their stems in a fixed order. */
export function breakdownsOf(p: DAWProject): Breakdown[] {
  const assets = p.audioAssets || {};
  const bySong = new Map<string, AudioAssetMeta[]>();
  for (const a of Object.values(assets)) {
    if (!a?.stem || !a.stemOf || !assets[a.stemOf]) continue;
    const list = bySong.get(a.stemOf) || [];
    list.push(a);
    bySong.set(a.stemOf, list);
  }
  const rank = (s: string) => { const i = STEM_ORDER.indexOf(s); return i < 0 ? STEM_ORDER.length : i; };
  return [...bySong.entries()].map(([songId, stems]) => ({
    song: assets[songId],
    stems: stems.sort((a, b) => rank(a.stem!) - rank(b.stem!) || a.id.localeCompare(b.id)),
  }));
}

/** The breakdown a given asset (a song or one of its stems) belongs to, if any. */
export function breakdownFor(p: DAWProject, assetId: string): Breakdown | null {
  const a = p.audioAssets?.[assetId];
  if (!a) return null;
  const songId = a.stemOf || a.id;
  return breakdownsOf(p).find((b) => b.song.id === songId) || null;
}

function audioUrl(projectId: string, assetId: string): string {
  return `/api/studio/audio/${encodeURIComponent(projectId)}/${encodeURIComponent(assetId)}`;
}

function songName(song: AudioAssetMeta): string {
  return clean(song.name.replace(/\.[a-z0-9]{2,4}$/i, ''), 70) || 'Song';
}

function seconds(n: number): string {
  const s = Math.max(0, Math.round(n));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function audioFacts(a: AudioAssetMeta) {
  return {
    sampleRate: a.sampleRate,
    channels: a.channels,
    durationSec: Math.round(a.duration * 1000) / 1000,
  };
}

export function songDtuCall(p: DAWProject, song: AudioAssetMeta): LensCall | null {
  if (!ID_RE.test(p.id) || p.id.startsWith('local_') || !ID_RE.test(song.id)) return null;
  const name = songName(song);
  const summary = `${name}: the full song as brought into the studio (${seconds(song.duration)}, ${song.sampleRate} Hz). Private.`;
  return {
    domain: 'dtu',
    action: 'create',
    input: {
      title: name,
      tags: ['studio', 'music', 'song'],
      source: 'studio-lens:breakdown',
      domain: 'studio',
      ...PRIVATE,
      mimeType: 'audio/wav',
      artifact: { url: audioUrl(p.id, song.id), name: `${name}.wav`, mimeType: 'audio/wav' },
      human: { summary },
      core: { definitions: [summary] },
      machine: { kind: 'song', projectId: p.id, assetId: song.id, bpm: p.bpm, ...audioFacts(song) },
      meta: { createdFrom: 'studio', visibility: 'private' },
    },
  };
}

export function stemDtuCall(p: DAWProject, song: AudioAssetMeta, stem: AudioAssetMeta, songDtuId: string): LensCall | null {
  if (!ID_RE.test(p.id) || p.id.startsWith('local_') || !ID_RE.test(stem.id) || !ID_RE.test(songDtuId) || !stem.stem) return null;
  const name = songName(song);
  const part = clean(stem.stem, 24).toLowerCase();
  const label = part.charAt(0).toUpperCase() + part.slice(1);
  const summary = `${label} from ${name}, split in the studio. Lines up sample for sample with the song. Private.`;
  return {
    domain: 'dtu',
    action: 'create',
    input: {
      title: `${name} (${label})`.slice(0, 80),
      tags: ['studio', 'music', 'stem', part],
      source: 'studio-lens:breakdown',
      domain: 'studio',
      ...PRIVATE,
      lineage: [songDtuId],
      mimeType: 'audio/wav',
      artifact: { url: audioUrl(p.id, stem.id), name: `${name} ${label}.wav`.slice(0, 96), mimeType: 'audio/wav' },
      human: { summary },
      core: { definitions: [summary] },
      machine: { kind: 'stem', stem: part, projectId: p.id, assetId: stem.id, songAssetId: song.id, songDtuId, bpm: p.bpm, ...audioFacts(stem) },
      meta: { createdFrom: 'studio', visibility: 'private' },
    },
  };
}

export function sessionDtuCall(p: DAWProject, kept: { songDtuId: string; song: AudioAssetMeta; stems: { meta: AudioAssetMeta; dtuId: string }[] }[]): LensCall | null {
  if (!ID_RE.test(p.id) || p.id.startsWith('local_') || !kept.length) return null;
  const title = clean(p.title, 70) || 'Studio session';
  const tracks = p.tracks.map((t) => ({
    name: clean(t.name, 60),
    type: t.type,
    role: t.role ?? null,
    muted: !!t.mute,
    volumeDb: Number.isFinite(t.volume) ? t.volume : null,
    pan: t.pan,
    clips: t.clips.length,
    effects: (t.effectChain || []).map((e) => clean(e.type, 40)),
  }));
  const parts = kept.flatMap((k) => k.stems.map((s) => s.meta.stem)).filter(Boolean);
  const summary = `${title}: a studio session at ${p.bpm} BPM with ${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'}, built from ${kept.map((k) => songName(k.song)).join(', ')} split into ${[...new Set(parts)].join(', ')}. Private.`;
  const lineage = kept.flatMap((k) => [k.songDtuId, ...k.stems.map((s) => s.dtuId)]);
  return {
    domain: 'dtu',
    action: 'create',
    input: {
      title,
      tags: ['studio', 'music', 'project', 'breakdown'],
      source: 'studio-lens:breakdown',
      domain: 'studio',
      ...PRIVATE,
      lineage,
      human: { summary },
      core: { definitions: [summary] },
      machine: {
        kind: 'studio_project',
        projectId: p.id,
        rev: (p as { rev?: number }).rev ?? null,
        bpm: p.bpm,
        key: p.key,
        scale: p.scale,
        timeSignature: p.timeSignature,
        tracks,
        songs: kept.map((k) => ({
          assetId: k.song.id,
          dtuId: k.songDtuId,
          stems: k.stems.map((s) => ({ stem: s.meta.stem, assetId: s.meta.id, dtuId: s.dtuId })),
        })),
        keptAt: new Date().toISOString(),
      },
      meta: { createdFrom: 'studio', visibility: 'private' },
    },
  };
}

function dtuIdOf(data: { ok?: boolean; result?: unknown }): string {
  if (!data || data.ok === false) return '';
  const r = (data.result && typeof data.result === 'object' ? data.result : data) as Record<string, unknown>;
  const d = (r.dtu && typeof r.dtu === 'object' ? r.dtu : r) as Record<string, unknown>;
  const id = String(d.id || '');
  return ID_RE.test(id) ? id : '';
}

export class KeepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeepError';
  }
}

/** Create a DTU and read it back; only an id the store returns twice counts as kept. */
async function createAndConfirm(call: LensCall, run: Run): Promise<string> {
  const created = await run(call.domain, call.action, call.input);
  const id = dtuIdOf(created.data);
  if (!id) throw new KeepError(created.data?.message || created.data?.error || 'The record store refused it.');
  const back = await run('dtu', 'get', { id });
  if (dtuIdOf(back.data) !== id) throw new KeepError(`Saved as ${id} but reading it back failed, so it isn't counted as kept.`);
  return id;
}

/** Whether an id written on an asset still names a DTU the person can read. */
async function stillThere(id: string | undefined, run: Run): Promise<boolean> {
  if (!id || !ID_RE.test(id)) return false;
  try {
    const back = await run('dtu', 'get', { id });
    return dtuIdOf(back.data) === id;
  } catch {
    return false;
  }
}

export interface KeepResult {
  /** asset id → DTU id, for every song and stem now kept (new or reused). */
  assetDtus: Record<string, string>;
  sessionDtuId: string;
  created: number;
  reused: number;
}

/**
 * Keep every breakdown in the project. Pass `only` to keep just the one a
 * song or stem asset belongs to. The caller writes `assetDtus` onto the asset
 * metadata and `sessionDtuId` onto `sessionDTUIds` (see applyKept).
 */
export async function keepBreakdown(
  p: DAWProject,
  opts: { only?: string; run?: Run; onStep?: (label: string) => void } = {},
): Promise<KeepResult> {
  const run: Run = opts.run || ((d, a, i) => lensRun(d, a, i) as ReturnType<Run>);
  const say = opts.onStep || (() => {});
  if (!p.id || p.id.startsWith('local_')) throw new KeepError('Save the project first, then keep it.');
  const all = breakdownsOf(p);
  const list = opts.only ? all.filter((b) => b.song.id === (p.audioAssets?.[opts.only!]?.stemOf || opts.only)) : all;
  if (!list.length) throw new KeepError('Split a song into stems first. Keep saves the song, its stems and this session.');
  const unsaved = list.flatMap((b) => [b.song, ...b.stems]).filter((a) => !a.uploaded);
  if (unsaved.length) throw new KeepError('Some audio is still uploading. Try again once the project says Saved.');

  const assetDtus: Record<string, string> = {};
  let created = 0;
  let reused = 0;
  const kept: { songDtuId: string; song: AudioAssetMeta; stems: { meta: AudioAssetMeta; dtuId: string }[] }[] = [];
  for (const b of list) {
    say(`Keeping ${songName(b.song)}`);
    let songDtuId = b.song.dtuId;
    if (await stillThere(songDtuId, run)) reused++;
    else {
      const call = songDtuCall(p, b.song);
      if (!call) throw new KeepError('This song can\'t be kept yet.');
      songDtuId = await createAndConfirm(call, run);
      created++;
    }
    assetDtus[b.song.id] = songDtuId!;
    const stems: { meta: AudioAssetMeta; dtuId: string }[] = [];
    for (const s of b.stems) {
      say(`Keeping the ${s.stem}`);
      let id = s.dtuId;
      // A stem made before its song DTU changed points at the old song; make it again.
      const linked = s.dtuSongId === songDtuId;
      if (linked && await stillThere(id, run)) reused++;
      else {
        const call = stemDtuCall(p, b.song, s, songDtuId!);
        if (!call) throw new KeepError(`The ${s.stem} can't be kept yet.`);
        id = await createAndConfirm(call, run);
        created++;
      }
      assetDtus[s.id] = id!;
      stems.push({ meta: s, dtuId: id! });
    }
    kept.push({ songDtuId: songDtuId!, song: b.song, stems });
  }
  say('Keeping the session');
  const sessionCall = sessionDtuCall(p, kept);
  if (!sessionCall) throw new KeepError('The session can\'t be kept yet.');
  const sessionDtuId = await createAndConfirm(sessionCall, run);
  created++;
  return { assetDtus, sessionDtuId, created, reused };
}

/** Write what was kept onto the project: DTU ids on the assets, the session DTU on the project. */
export function applyKept(p: DAWProject, r: KeepResult): DAWProject {
  const assets = { ...(p.audioAssets || {}) };
  const songOf = (id: string) => assets[id]?.stemOf;
  for (const [assetId, dtuId] of Object.entries(r.assetDtus)) {
    const a = assets[assetId];
    if (!a) continue;
    const songId = songOf(assetId);
    assets[assetId] = { ...a, dtuId, ...(songId ? { dtuSongId: r.assetDtus[songId] } : {}) };
  }
  const ids = (p.sessionDTUIds || []).filter((x) => x !== r.sessionDtuId);
  return { ...p, audioAssets: assets, sessionDTUIds: [...ids, r.sessionDtuId].slice(-50) };
}
