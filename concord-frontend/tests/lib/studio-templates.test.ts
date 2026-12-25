/** The Studio's starting points: complete, in key, and honest when a sound doesn't load. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_TEMPLATES, buildTemplate, openTemplate } from '@/lib/daw/templates';
import { sessionMap } from '@/lib/daw/session-map';
import { lay, placeSounds } from '@/lib/daw/sounds/arrange';
import { resetEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import { stockSound } from '@/lib/daw/stock-sounds';
import { createProject } from '@/lib/daw/project';
import { instrumentOptions } from '@/lib/daw/presets';

const listed = JSON.parse(readFileSync(join(__dirname, '../../public/sounds/effects.json'), 'utf8')) as { effects: SoundEffect[] };
const pcm = (seconds: number, rate = 100) => ({ channels: [new Float32Array(Math.round(seconds * rate)).fill(0.5)], sampleRate: rate });
const load = async (id: string) => pcm(listed.effects.find((e) => e.id === id)!.n / 44100);
const bar = 4;

beforeEach(() => { resetEffects(); vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => listed })); });
afterEach(() => { vi.unstubAllGlobals(); resetEffects(); });

describe('every starting point', () => {
  it('plays real sounds and names no effect that is missing from the library', () => {
    const playable = new Set(instrumentOptions().map((o) => o.id));
    const ids = new Set(listed.effects.map((e) => e.id));
    for (const t of STUDIO_TEMPLATES) {
      const p = t.build();
      expect(p.bpm, t.id).toBe(t.bpm);
      expect(new Set(p.tracks.map((x) => x.name)).size, `${t.id} track names`).toBe(p.tracks.length);
      expect(p.tracks.some((x) => x.clips.length), t.id).toBe(t.playable);
      for (const x of p.tracks) if (x.instrumentId) expect(playable.has(x.instrumentId), `${t.id} ${x.instrumentId}`).toBe(true);
      for (const x of p.tracks) for (const c of x.clips) if (c.patternId) expect(p.drumPatterns?.[c.patternId], `${t.id} ${x.name}`).toBeTruthy();
      for (const s of t.sounds || []) expect(ids.has(s.id) || !!stockSound(s.id), `${t.id} ${s.id}`).toBe(true);
      if (t.from) expect(t.from).toBeLessThan(sessionMap(p, t.sounds).bars);
    }
    expect(buildTemplate('no-such-one').tracks).toEqual([]);
  });

  it('has a limiter on the way out wherever there is music', () => {
    for (const t of STUDIO_TEMPLATES.filter((x) => x.playable)) expect(t.build().masterBus.inserts.map((i) => i.type), t.id).toContain('limiter');
  });

  it('voice sessions are ready to record, and their music dips under that voice', () => {
    for (const [id, name] of [['podcast', 'Host'], ['story', 'Narrator']]) {
      const p = buildTemplate(id);
      const voice = p.tracks.find((t) => t.name === name)!;
      expect(voice.armed).toBe(true);
      expect(p.transport.metronome).toBe(false);
      const bus = p.tracks.find((t) => t.name === 'Music bed')!;
      expect(bus.effectChain[0].params.sidechain).toBe(voice.id);
      for (const t of p.tracks.filter((x) => x.type === 'midi')) expect(t.outputTarget).toBe(bus.id);
      expect(voice.outputTarget).not.toBe(bus.id);
    }
  });
});

describe('opening one', () => {
  it('brings its effects in as clips that can be fetched again elsewhere', async () => {
    const { project, audio, missing } = await openTemplate('demo', 100, load);
    expect(missing).toEqual([]);
    const street = project.tracks.find((t) => t.name === 'Street')!;
    expect(street.clips).toHaveLength(2);
    expect(street.clips[0].lengthBeats).toBe(12 * bar); // a background fills its bars
    expect(street.clips[0].seamless).toBe(true);
    for (const t of project.tracks.filter((x) => x.type === 'audio')) for (const c of t.clips) {
      expect(audio.has(c.audioBufferId!)).toBe(true);
      expect(project.audioAssets![c.audioBufferId!].stockId).toMatch(/^fx:|^cym|^fx-/);
    }
  });

  it('starts a swell early so its peak lands on the bar', async () => {
    const { project } = await openTemplate('score', 100, load);
    const swell = project.tracks.find((t) => t.name === 'Swells')!.clips.find((c) => c.startBeat > 0)!;
    expect(swell.startBeat).toBeCloseTo(8 * bar - (6.5 * 108) / 60, 5);
  });

  it('opens without the sounds that failed, and names them', async () => {
    const { project, missing } = await openTemplate('lofi', 100, async (id) => { if (id === 'vinyl-2') throw new Error('offline'); return load(id); });
    expect(missing).toEqual([listed.effects.find((e) => e.id === 'vinyl-2')!.name]);
    expect(project.tracks.some((t) => t.name === 'Vinyl')).toBe(false);
    expect(project.tracks.some((t) => t.name === 'Rain')).toBe(true);
    resetEffects();
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503 }));
    const none = await openTemplate('lofi', 100, load);
    expect(none.missing).toHaveLength(2);
    expect(none.project.tracks.some((t) => t.clips.length)).toBe(true);
  });

  it('gives the song its own copy of each sound', async () => {
    const kept = pcm(18);
    const { audio } = await placeSounds(createProject('t', 60), [{ id: 'rain-light', track: 'Rain', bar: 0 }], 100, async () => kept);
    [...audio.values()][0].channels[0][0] = 0;
    expect(kept.channels[0][0]).toBe(0.5);
  });

  it('refuses a part that is not in the library', () => {
    expect(() => lay('no-such:bass', [[0, 4]])).toThrow(/no-such:bass/);
  });
});

describe('the picture of a session', () => {
  it('draws every track and every placed sound where it plays', () => {
    const t = STUDIO_TEMPLATES.find((x) => x.id === 'score')!;
    const m = sessionMap(t.build(), t.sounds);
    const row = (n: string) => m.rows.find((r) => r.name === n)!;
    expect(row('Horns').spans).toEqual([[32, 32]]);
    expect(row('Swells').spans[1][0]).toBeCloseTo(32 - 11.7, 5);
    expect(m.beats).toBe(m.bars * 4);
    expect(sessionMap(createProject('t')).bars).toBeGreaterThanOrEqual(1);
  });
});
