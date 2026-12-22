import { describe, expect, it, vi, beforeEach } from 'vitest';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: {} }));

import { applyStems, runStemSplit, StemSplitError, type PlacedStem } from '@/lib/daw/stem-split';
import { buildTemplate } from '@/lib/daw/templates';
import { createTrack } from '@/lib/daw/project';
import * as ops from '@/components/studio/daw/ops';
import type { DAWProject } from '@/lib/daw/types';

function songProject(): { p: DAWProject; clipId: string; trackId: string } {
  const base = buildTemplate('empty');
  const t = { ...createTrack('audio', base.tracks.length, { name: 'Naz x Demons', role: 'other' }) };
  let p: DAWProject = { ...base, bpm: 96, tracks: [...base.tracks, t], audioAssets: { aud_song: { id: 'aud_song', name: 'Naz x Demons.mp3', sampleRate: 48000, duration: 138.16, channels: 2, waveformPeaks: [], uploaded: true } } };
  const r = ops.addAudioClip(p, t.id, 4, 221.06, 'aud_song', 'Naz x Demons.mp3');
  p = ops.mapClip(r.project, r.clip!.id, (c) => ({ ...c, offset: 1.5, timeStretch: 1, gain: -2, fadeIn: 0.5, pitchEdits: { notes: [] } as never }));
  return { p, clipId: r.clip!.id, trackId: t.id };
}
const stem = (s: string, name: string, role: PlacedStem['role']): PlacedStem => ({
  stem: s, name, role, meta: { id: `aud_song-${s}-x`, name, sampleRate: 48000, duration: 138.16, channels: 2, waveformPeaks: [], uploaded: true },
});
const STEMS = [stem('other', 'Other', 'other'), stem('vocals', 'Vocals', 'vocal'), stem('bass', 'Bass', 'bass'), stem('drums', 'Drums', 'drums')];

describe('applyStems', () => {
  it('puts each stem on its own track under the song, in sync with it', () => {
    const { p, clipId, trackId } = songProject();
    const src = ops.findClip(p, clipId)!.clip;
    const { project, trackIds } = applyStems(p, clipId, STEMS);
    expect(trackIds).toHaveLength(4);
    const at = project.tracks.findIndex((t) => t.id === trackId);
    const added = project.tracks.slice(at + 1, at + 5);
    expect(added.map((t) => t.name)).toEqual(['Vocals', 'Drums', 'Bass', 'Other']);
    expect(added.map((t) => t.role)).toEqual(['vocal', 'drums', 'bass', 'other']);
    for (const t of added) {
      expect(t.type).toBe('audio');
      expect(t.clips).toHaveLength(1);
      const c = t.clips[0];
      expect(c.trackId).toBe(t.id);
      expect([c.startBeat, c.lengthBeats, c.offset, c.timeStretch, c.gain, c.fadeIn]).toEqual([src.startBeat, src.lengthBeats, src.offset, src.timeStretch, src.gain, src.fadeIn]);
      expect(c.pitchEdits).toBeUndefined();
      expect(project.audioAssets?.[c.audioBufferId!]?.uploaded).toBe(true);
    }
  });

  it('keeps the original, muted and labelled', () => {
    const { p, clipId, trackId } = songProject();
    const { project } = applyStems(p, clipId, STEMS);
    const orig = project.tracks.find((t) => t.id === trackId)!;
    expect(orig.mute).toBe(true);
    expect(orig.name).toBe('Naz x Demons (original)');
    expect(orig.clips.map((c) => c.id)).toEqual([clipId]);
    expect(project.audioAssets?.aud_song).toBeDefined();
  });

  it('gives stem tracks unique names when the session already has a Vocals track', () => {
    const { p, clipId } = songProject();
    const q = { ...p, tracks: [...p.tracks, createTrack('audio', p.tracks.length, { name: 'Vocals' })] };
    const names = applyStems(q, clipId, STEMS).project.tracks.map((t) => t.name);
    expect(names).toContain('Vocals 2');
    expect(new Set(names).size).toBe(names.length);
  });

  it('changes nothing for a clip that is not there', () => {
    const { p } = songProject();
    expect(applyStems(p, 'nope', STEMS).project).toBe(p);
  });
});

describe('runStemSplit', () => {
  beforeEach(() => lensRun.mockReset());
  const ok = (job: unknown) => ({ data: { ok: true, result: { job }, error: null } });

  it('waits through queued and running, then returns the stems', async () => {
    const stems = [{ stem: 'vocals', assetId: 'a-vocals', name: 'Vocals', role: 'vocal', sampleRate: 48000, channels: 2, duration: 1 }];
    lensRun
      .mockResolvedValueOnce(ok({ jobId: 'j', state: 'queued', queuePosition: 1 }))
      .mockResolvedValueOnce(ok({ jobId: 'j', state: 'running' }))
      .mockResolvedValueOnce(ok({ jobId: 'j', state: 'done', stems }));
    const seen: string[] = [];
    const out = await runStemSplit('p', 'a', { onState: (j) => seen.push(j.state), sleep: async () => {} });
    expect(out).toEqual(stems);
    expect(seen).toEqual(['queued', 'running', 'done']);
    expect(lensRun.mock.calls[0]).toEqual(['studio', 'stems-split', { projectId: 'p', assetId: 'a' }]);
    expect(lensRun.mock.calls[1]).toEqual(['studio', 'stems-status', { jobId: 'j' }]);
  });

  it('says plainly when the server has no splitter', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, result: null, error: 'No stem splitter is installed', reason: 'no_separator' } });
    const err = await runStemSplit('p', 'a', { sleep: async () => {} }).catch((e) => e);
    expect(err).toBeInstanceOf(StemSplitError);
    expect(err.reason).toBe('no_separator');
    expect(err.message).toMatch(/isn't set up on this server/);
  });

  it('reports a failed job', async () => {
    lensRun
      .mockResolvedValueOnce(ok({ jobId: 'j', state: 'running' }))
      .mockResolvedValueOnce(ok({ jobId: 'j', state: 'failed', reason: 'quota' }));
    const err = await runStemSplit('p', 'a', { sleep: async () => {} }).catch((e) => e);
    expect(err.reason).toBe('quota');
    expect(err.message).toMatch(/storage is full/);
  });
});
