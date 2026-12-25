/** The song that ships already taken apart: its parts, its breakdown, and what may be done with it. */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_SONG, demoSongAudio, isDemoSongAudio, openDemoSong, usesDemoSong } from '@/lib/daw/demo-song';
import { breakdownsOf } from '@/lib/daw/keep-breakdown';
import { isRebuildableStock } from '@/lib/daw/persistence';
import { createProject } from '@/lib/daw/project';
import { linedUp, type SongBreakdown } from '@/lib/daw/song-breakdown';

const DIR = join(process.cwd(), 'public/sounds/songs/demons-distractions');
const shipped = JSON.parse(readFileSync(join(DIR, 'breakdown.json'), 'utf8')) as SongBreakdown;
const level: Record<string, number> = { vocals: 0.1, drums: 0.2, bass: 0.3, other: 0.05 };
const RATE = 8000;

/** Decodes each part to a steady level, so sums can be read off. */
const ctx = {
  sampleRate: RATE,
  decodeAudioData: async (b: ArrayBuffer) => {
    const v = b.byteLength === 8 ? new Float64Array(b)[0] : 0;
    return { numberOfChannels: 2, sampleRate: RATE, length: RATE * 139, getChannelData: () => new Float32Array(RATE * 139).fill(v) };
  },
} as unknown as BaseAudioContext;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const part = url.match(/(\w+)\.mp3/)?.[1];
    return { ok: true, json: async () => shipped, arrayBuffer: async () => new Float64Array([level[part || ''] ?? 0]).buffer };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the demo song', () => {
  it('ships its four parts and a breakdown that points at them', () => {
    for (const p of Object.keys(level)) expect(statSync(join(DIR, `${p}.mp3`)).size).toBeGreaterThan(500_000);
    expect(shipped.assetId).toBe(DEMO_SONG.id);
    expect(shipped.grid?.bpm).toBe(96);
    expect(shipped.sections.length).toBeGreaterThan(3);
  });

  it('opens on its own tempo, key and bars with the parts playing and the mix muted', async () => {
    const { project, audio } = await openDemoSong(ctx);
    expect([project.bpm, project.key, project.scale]).toEqual([96, 'Ab', 'minor']);
    expect(project.tracks.map((t) => [t.name, t.mute])).toEqual([['Demons & Distractions (original)', true], ['Vocals', false], ['Drums', false], ['Bass', false], ['Music', false]]);
    expect(linedUp(project, shipped)).toBe(true);
    expect(audio.size).toBe(5);
    expect(audio.get(DEMO_SONG.id)!.channels[0][1000]).toBeCloseTo(0.65, 5); // the mix is the four parts together
    expect(breakdownsOf(project)[0].stems).toHaveLength(4);
  });

  it('is fetched again instead of uploaded, and stays theirs', async () => {
    const { project } = await openDemoSong(ctx);
    const assets = Object.values(project.audioAssets!);
    expect(assets.every((a) => isRebuildableStock(a) && isDemoSongAudio(a.stockId))).toBe(true);
    const one = await demoSongAudio(ctx, assets[3].stockId!);
    expect(one!.channels[0][10]).toBeCloseTo(0.3, 5);
    expect(await demoSongAudio(ctx, 'demo-song:kazoo')).toBeNull();
    expect(usesDemoSong(project)).toBe(true);
    expect(usesDemoSong(createProject('Mine'))).toBe(false);
  });

  it('says so when the song does not load, and can be tried again', async () => {
    vi.resetModules();
    const fresh = await import('@/lib/daw/demo-song');
    const good = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    await expect(fresh.openDemoSong(ctx)).rejects.toThrow(/503/);
    vi.stubGlobal('fetch', good);
    expect((await fresh.openDemoSong(ctx)).audio.size).toBe(5);
  });
});
