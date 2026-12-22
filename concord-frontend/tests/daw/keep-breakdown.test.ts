import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(), api: {} }));

import { applyStems, type PlacedStem } from '@/lib/daw/stem-split';
import { applyKept, breakdownFor, breakdownsOf, keepBreakdown, KeepError, songDtuCall } from '@/lib/daw/keep-breakdown';
import { buildTemplate } from '@/lib/daw/templates';
import { createTrack } from '@/lib/daw/project';
import * as ops from '@/components/studio/daw/ops';
import type { DAWProject } from '@/lib/daw/types';

function splitProject(): DAWProject {
  const base = buildTemplate('empty');
  const t = createTrack('audio', base.tracks.length, { name: 'Naz x Demons' });
  let p: DAWProject = {
    ...base, id: 'proj_abc', title: 'Breakdown test', bpm: 96, tracks: [...base.tracks, t],
    audioAssets: { aud_song: { id: 'aud_song', name: 'Naz x Demons.mp3', sampleRate: 48000, duration: 138.16, channels: 2, waveformPeaks: [], uploaded: true } },
  };
  const r = ops.addAudioClip(p, t.id, 0, 221, 'aud_song', 'Naz x Demons.mp3');
  p = r.project;
  const stems: PlacedStem[] = (['other', 'vocals', 'bass', 'drums'] as const).map((s) => ({
    stem: s, name: s, role: 'other',
    meta: { id: `aud_song-${s}-x`, name: s, sampleRate: 48000, duration: 138.16, channels: 2, waveformPeaks: [], uploaded: true, stem: s, stemOf: 'aud_song' },
  }));
  return applyStems(p, r.clip!.id, stems).project;
}

/** A DTU store that remembers what it was given. */
function fakeStore() {
  const dtus = new Map<string, Record<string, unknown>>();
  let n = 0;
  const run = vi.fn(async (domain: string, action: string, input: Record<string, unknown>) => {
    if (domain === 'dtu' && action === 'create') {
      const id = `dtu_${++n}`;
      dtus.set(id, { id, ...input });
      return { data: { ok: true, result: { dtu: { id } } } };
    }
    if (domain === 'dtu' && action === 'get') {
      const d = dtus.get(String(input.id));
      return { data: d ? { ok: true, result: { dtu: d } } : { ok: false, error: 'not found' } };
    }
    return { data: { ok: false, error: 'unexpected' } };
  });
  return { dtus, run };
}

describe('breakdownsOf', () => {
  it('finds the song and its stems in a fixed order', () => {
    const p = splitProject();
    const [b] = breakdownsOf(p);
    expect(b.song.id).toBe('aud_song');
    expect(b.stems.map((s) => s.stem)).toEqual(['vocals', 'drums', 'bass', 'other']);
    expect(breakdownFor(p, 'aud_song-drums-x')?.song.id).toBe('aud_song');
    expect(breakdownFor(p, 'aud_song')?.stems).toHaveLength(4);
  });

  it('is empty before a split', () => {
    const p = splitProject();
    const q = { ...p, audioAssets: { aud_song: p.audioAssets!.aud_song } };
    expect(breakdownsOf(q)).toEqual([]);
  });
});

describe('keepBreakdown', () => {
  it('keeps the song, each stem and the session as private DTUs linked by lineage', async () => {
    const p = splitProject();
    const { dtus, run } = fakeStore();
    const r = await keepBreakdown(p, { run });
    expect(r.created).toBe(6);
    expect(dtus.size).toBe(6);
    for (const d of dtus.values()) {
      expect(d.visibility).toBe('private');
      expect(d.consent).toEqual({ publishToMarketplace: false, shareToFeed: false, allowCitations: false, allowAiTraining: false });
    }
    const songId = r.assetDtus.aud_song;
    const song = dtus.get(songId)!;
    expect((song.machine as { kind: string }).kind).toBe('song');
    expect((song.artifact as { url: string }).url).toBe('/api/studio/audio/proj_abc/aud_song');
    const vocals = dtus.get(r.assetDtus['aud_song-vocals-x'])!;
    expect((vocals.machine as { kind: string; stem: string }).kind).toBe('stem');
    expect((vocals.machine as { stem: string }).stem).toBe('vocals');
    expect(vocals.lineage).toEqual([songId]);
    expect(vocals.title).toBe('Naz x Demons (Vocals)');
    const session = dtus.get(r.sessionDtuId)!;
    const m = session.machine as { kind: string; bpm: number; tracks: { name: string; muted: boolean }[]; songs: { stems: unknown[] }[] };
    expect(m.kind).toBe('studio_project');
    expect(m.bpm).toBe(96);
    expect(m.songs[0].stems).toHaveLength(4);
    expect(m.tracks.find((t) => t.name === 'Naz x Demons (original)')?.muted).toBe(true);
    expect(session.lineage).toEqual([songId, ...['vocals', 'drums', 'bass', 'other'].map((s) => r.assetDtus[`aud_song-${s}-x`])]);
  });

  it('reuses the song and stems the second time and adds only a new session', async () => {
    const { dtus, run } = fakeStore();
    const first = await keepBreakdown(splitProject(), { run });
    const p = applyKept(splitProject(), first);
    expect(p.audioAssets!.aud_song.dtuId).toBe(first.assetDtus.aud_song);
    expect(p.audioAssets!['aud_song-bass-x'].dtuSongId).toBe(first.assetDtus.aud_song);
    expect(p.sessionDTUIds).toEqual([first.sessionDtuId]);
    const second = await keepBreakdown(p, { run });
    expect(second.created).toBe(1);
    expect(second.reused).toBe(5);
    expect(second.assetDtus).toEqual(first.assetDtus);
    expect(dtus.size).toBe(7);
    expect(applyKept(p, second).sessionDTUIds).toEqual([first.sessionDtuId, second.sessionDtuId]);
  });

  it('makes a song DTU again when the old one is gone', async () => {
    const { dtus, run } = fakeStore();
    const first = await keepBreakdown(splitProject(), { run });
    const p = applyKept(splitProject(), first);
    dtus.delete(first.assetDtus.aud_song);
    const again = await keepBreakdown(p, { run });
    expect(again.assetDtus.aud_song).not.toBe(first.assetDtus.aud_song);
    // stems are remade so their lineage points at the new song
    expect(again.created).toBe(6);
  });

  it('refuses an unsaved project, a project with no split, and audio still uploading', async () => {
    const { run } = fakeStore();
    await expect(keepBreakdown({ ...splitProject(), id: 'local_1' }, { run })).rejects.toThrow(/Save the project first/);
    const p = splitProject();
    await expect(keepBreakdown({ ...p, audioAssets: { aud_song: p.audioAssets!.aud_song } }, { run })).rejects.toThrow(/Split a song into stems first/);
    const q = { ...p, audioAssets: { ...p.audioAssets, 'aud_song-drums-x': { ...p.audioAssets!['aud_song-drums-x'], uploaded: false } } };
    await expect(keepBreakdown(q, { run })).rejects.toBeInstanceOf(KeepError);
    expect(run).not.toHaveBeenCalled();
  });

  it('does not count a DTU that does not read back', async () => {
    const run = vi.fn(async (_d: string, action: string) => (action === 'create'
      ? { data: { ok: true, result: { dtu: { id: 'dtu_9' } } } }
      : { data: { ok: false, error: 'not found' } }));
    await expect(keepBreakdown(splitProject(), { run })).rejects.toThrow(/reading it back failed/);
  });

  it('passes on the store refusing', async () => {
    const run = vi.fn(async () => ({ data: { ok: false, error: 'usage_rights_denied', message: 'Cannot derive from these DTUs' } }));
    await expect(keepBreakdown(splitProject(), { run })).rejects.toThrow(/Cannot derive/);
  });
});

describe('songDtuCall', () => {
  it('strips markup from the file name used as the title', () => {
    const p = splitProject();
    const call = songDtuCall(p, { ...p.audioAssets!.aud_song, name: '<b>Hit</b>.wav' })!;
    expect(call.input.title).toBe('b Hit /b');
  });
});
