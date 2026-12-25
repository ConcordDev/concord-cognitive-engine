import { afterEach, describe, it, expect, vi } from 'vitest';
import { hearVoice, sungPitches } from '@/lib/daw/tune-vocal';
import { Fft } from '@/lib/daw/vocal/fft';
import { cleanVocal, roomRing, STRONG } from '@/lib/daw/vocal/clean';
import { compareTiming, followTime, lineUp, makeDouble } from '@/lib/daw/vocal/align';
import { findEsses, isMadeDevice, planVocalChain } from '@/lib/daw/vocal/chain';
import { busiestSpan, cleanNotes, finishDefaults, finishVocal, onlySpan } from '@/lib/daw/vocal/finish';
import { applyMade, canApplyMade, cleanTrack, doubleTrack, hasMadeAudio, lineUpTrack, putBack, vocalSources } from '@/lib/daw/vocal/tracks';
import { runVocalJob } from '@/lib/daw/vocal/jobs';
import { biquadMagnitude } from '@/lib/daw/dsp/eq-bands';
import { createDeesser } from '@/lib/daw/dsp/mix-devices';
import { assetMeta, createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';
import type { PcmAudio, renderProject } from '@/lib/daw/render';

const SR = 22050;

function noise(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1; };
}

/** A made-up singer: words of different pitch and vowel with silences between, and an S on some. */
function sing(seconds: number, seed = 7, sr = SR): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  const rnd = noise(seed);
  let at = 0.15;
  let word = 0;
  while (at < seconds - 0.4) {
    const len = 0.18 + 0.2 * Math.abs(rnd());
    const hz = 140 * Math.pow(2, Math.round(5 * Math.abs(rnd())) / 12);
    const vowel = 500 + 1500 * Math.abs(rnd());
    const a = Math.round(at * sr);
    const n = Math.round(len * sr);
    for (let i = 0; i < n && a + i < out.length; i++) {
      const t = i / sr;
      const env = Math.min(1, i / (0.01 * sr), (n - i) / (0.02 * sr));
      let v = 0;
      for (let h = 1; h * hz < sr / 2.5 && h < 24; h++) v += (Math.exp(-(((h * hz - vowel) / 500) ** 2)) + 0.25 / h) * Math.sin(2 * Math.PI * h * hz * t);
      out[a + i] = 0.12 * env * v;
    }
    if (word % 2) for (let i = 0; i < 0.08 * sr && a + n + i < out.length; i++) { const x = rnd(); out[a + n + i] = 0.12 * (x - (i ? rndPrev : 0)); rndPrev = x; }
    at += len + (word % 3 === 2 ? 0.45 : 0.14);
    word++;
  }
  return out;
}
let rndPrev = 0;

const power = (x: ArrayLike<number>, pick: (i: number) => boolean = () => true) => { let s = 0; let n = 0; for (let i = 0; i < x.length; i++) if (pick(i)) { s += x[i] ** 2; n++; } return 10 * Math.log10(s / Math.max(1, n) + 1e-14); };
const snr = (got: Float32Array, want: Float32Array) => power(want) - power(got.map((v, i) => v - want[i]));

describe('Fft', () => {
  it('comes back to where it started and finds a tone', () => {
    const f = new Fft(256);
    const re = Float64Array.from({ length: 256 }, (_, i) => Math.cos((2 * Math.PI * 10 * i) / 256));
    const im = new Float64Array(256);
    const was = re.slice();
    f.run(re, im);
    expect(re[10]).toBeCloseTo(128, 6);
    expect(Math.abs(re[11])).toBeLessThan(1e-9);
    f.run(re, im, true);
    re.forEach((v, i) => expect(v).toBeCloseTo(was[i], 9));
  });
});

describe('cleaning a take', () => {
  const dry = sing(12);
  const gap = (i: number) => dry[i] === 0 && dry[i - 400] === 0 && dry[i + 400] === 0;
  const off = { noise: 0, room: 0, breaths: 0, pops: false };

  it('takes the noise out of the gaps and leaves the voice nearer to the clean one than it was', () => {
    const rnd = noise(3);
    const noisy = dry.map((v) => v + 0.012 * rnd());
    const r = cleanVocal([noisy], SR, { ...off, noise: 1 });
    expect(r.channels[0].length).toBe(noisy.length);
    expect(power(noisy, gap) - power(r.channels[0], gap)).toBeGreaterThan(12);
    expect(snr(r.channels[0], dry)).toBeGreaterThan(snr(noisy, dry) + 1);
    expect(r.report.noiseBefore! - r.report.noiseAfter!).toBeGreaterThan(8);
  });

  it('changes nothing when every amount is zero', () => {
    const r = cleanVocal([dry], SR, off);
    expect(snr(r.channels[0], dry)).toBeGreaterThan(90);
  });

  it('leaves noise alone when the take never goes quiet, and says it did not measure any', () => {
    const rnd = noise(5);
    const wall = Float32Array.from({ length: SR * 4 }, () => 0.2 * rnd());
    const r = cleanVocal([wall], SR, { ...off, noise: 1 });
    expect(r.report.noiseBefore).toBeNull();
    expect(snr(r.channels[0], wall)).toBeGreaterThan(90);
    expect(cleanNotes([r.report])[0]).toMatch(/left alone/);
  });

  it('takes out a mic pop without touching the words around it', () => {
    const popped = dry.slice();
    const at = 5 * SR;
    for (let i = 0; i < 0.08 * SR; i++) popped[at + i] += 0.6 * Math.sin((2 * Math.PI * 45 * i) / SR) * Math.exp(-i / (0.02 * SR));
    const r = cleanVocal([popped], SR, { ...off, pops: true });
    const near = (i: number) => i >= at && i < at + 0.08 * SR;
    expect(r.report.pops).toBe(1);
    expect(power(popped.map((v, i) => v - dry[i]), near) - power(r.channels[0].map((v, i) => v - dry[i]), near)).toBeGreaterThan(8);
    expect(cleanVocal([dry], SR, { ...off, pops: true }).report.pops).toBe(0);
  });

  it('softens a breath between phrases', () => {
    const rnd = noise(9);
    const words = sing(12);
    const from = Array.from({ length: words.length }, (_, i) => i).find((i) => i > SR && words.subarray(i, i + 0.4 * SR).every((v) => v === 0))!;
    const air = noise(21);
    const breathy = words.map((v, i) => v + 0.0004 * rnd() + (i > from + 0.05 * SR && i < from + 0.33 * SR ? 0.018 * air() : 0));
    const r = cleanVocal([breathy], SR, { ...off, breaths: 1 });
    const inBreath = (i: number) => i > from + 0.12 * SR && i < from + 0.26 * SR;
    expect(r.report.breaths).toBeGreaterThanOrEqual(1);
    expect(power(breathy, inBreath) - power(r.channels[0], inBreath)).toBeGreaterThan(8);
  });

  it('hears how long a room rings, and turns the ring down', () => {
    const rnd = noise(11);
    const ring = Float32Array.from({ length: SR }, (_, i) => (i < 100 ? 0 : rnd() * 0.05 * Math.pow(10, (-3 * i) / SR / 0.6)));
    const wet = dry.slice();
    const n = 1 << 19;
    const f = new Fft(n);
    const a = new Float64Array(n); const ai = new Float64Array(n); const b = new Float64Array(n); const bi = new Float64Array(n);
    a.set(dry); b.set(ring); f.run(a, ai); f.run(b, bi);
    for (let k = 0; k < n; k++) { const r = a[k] * b[k] - ai[k] * bi[k]; ai[k] = a[k] * bi[k] + ai[k] * b[k]; a[k] = r; }
    f.run(a, ai, true);
    for (let i = 0; i < wet.length; i++) wet[i] += a[i];
    const r = cleanVocal([wet], SR, { ...off, room: 1 });
    expect(r.report.roomSeconds).toBeGreaterThan(0.4);
    expect(r.report.roomSeconds).toBeLessThan(0.85);
    expect(power(wet, gap) - power(r.channels[0], gap)).toBeGreaterThan(5);
    expect(snr(r.channels[0], dry)).toBeGreaterThan(snr(wet, dry));
  });

  it('finds no room where sound stops dead', () => {
    const level = Float32Array.from({ length: 400 }, (_, i) => (i % 40 < 20 ? 0.01 : 1e-12));
    expect(roomRing(level, 0.01, -80)).toBeNull();
  });

  it('works through a long take in parts with no seams', () => {
    const long = new Float32Array(SR * 240);
    for (let i = 0; i < long.length; i++) long[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / SR);
    const r = cleanVocal([long], SR, off);
    expect(r.channels[0].length).toBe(long.length);
    expect(snr(r.channels[0], long)).toBeGreaterThan(80);
  });

  it('hands back a clip too short to read', () => {
    const r = cleanVocal([new Float32Array(100).fill(0.1)], SR, STRONG);
    expect(r.channels[0][50]).toBeCloseTo(0.1);
  });
});

describe('lining up a double', () => {
  const lead = sing(12);
  const wobble = (t: number) => t + 0.07 * Math.sin(2 * Math.PI * 0.21 * t) + 0.03;

  it('pulls a loose double onto the lead', () => {
    const double = followTime([lead], SR, lead.length, wobble);
    const r = lineUp(lead, double, SR)!;
    expect(r.before.averageMs).toBeGreaterThan(30);
    expect(r.after.averageMs).toBeLessThan(r.before.averageMs / 3);
    expect(r.before.alike).toBeGreaterThan(0.6);
    expect(r.channels[0].length).toBe(lead.length);
  });

  it('knows two different lines are not a double', () => {
    expect(compareTiming(lead, lead.slice().reverse(), SR)!.alike).toBeLessThan(0.4);
  });

  it('copies the take exactly where the timing already fits', () => {
    const same = followTime([lead], SR, lead.length, (t) => t);
    expect(snr(same[0], lead)).toBeGreaterThan(60);
  });

  it('cannot compare next to nothing', () => {
    expect(compareTiming(lead.subarray(0, 1000), lead.subarray(0, 1000), SR)).toBeNull();
    expect(lineUp(new Float32Array(SR * 2), [new Float32Array(SR * 2)], SR)).toBeNull();
  });

  it('sings a double that is close to the lead but never the same', () => {
    const [left] = makeDouble([lead], SR, -1);
    const [right] = makeDouble([lead], SR, 1);
    const t = compareTiming(lead, left, SR)!;
    expect(left.length).toBe(lead.length);
    expect(t.averageMs).toBeGreaterThan(4);
    expect(t.averageMs).toBeLessThan(40);
    expect(snr(left, right)).toBeLessThan(6);
  });
});

function song(tracks: Array<{ name: string; pcm: PcmAudio; offset?: number }>): { project: DAWProject; audio: Map<string, PcmAudio>; ids: string[] } {
  const project = createProject('Test', 120);
  const audio = new Map<string, PcmAudio>();
  project.audioAssets = {};
  project.tracks = tracks.map((t, i) => {
    const id = `aud_${i}`;
    audio.set(id, t.pcm);
    project.audioAssets![id] = assetMeta(id, t.name, t.pcm.channels, t.pcm.sampleRate);
    const track = createTrack('audio', i, { name: t.name });
    const seconds = t.pcm.channels[0].length / t.pcm.sampleRate - (t.offset || 0);
    track.clips = [{ ...createMidiClip(track, 0, seconds * 2), type: 'audio', midiNotes: undefined, looped: false, audioBufferId: id, offset: t.offset || 0 }];
    return track;
  });
  return { project, audio, ids: project.tracks.map((t) => t.id) };
}

/** Plays the first audible audio track dry, through its Vocal level only. Stands in for the browser's renderer. */
const render = (async (p: DAWProject, audio: Map<string, PcmAudio>, o: { startBeat?: number; endBeat?: number; onlyTrackIds?: string[] | null } = {}) => {
  const t = p.tracks.find((q) => o.onlyTrackIds?.includes(q.id))!;
  const pcm = audio.get(t.clips[0].audioBufferId!)!;
  const from = Math.round((((o.startBeat || 0) - t.clips[0].startBeat) / 2 + (t.clips[0].offset || 0)) * pcm.sampleRate);
  const to = from + Math.round((((o.endBeat || 8) - (o.startBeat || 0)) / 2) * pcm.sampleRate);
  const k = t.effectChain.some((e) => e.type === 'compressor') ? 0.5 : 1;
  return { sampleRate: pcm.sampleRate, channels: [pcm.channels[0].slice(from, to).map((v) => v * k)] };
}) as unknown as typeof renderProject;

describe('the tools on a track', () => {
  const lead = sing(10);
  const pcm = (x: Float32Array): PcmAudio => ({ channels: [x], sampleRate: SR });

  it('cleans, cleans again from the first recording, and puts it back', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }]);
    project.tracks[0].takes = [{ id: 'k', name: 'Take 1', audioBufferId: 'aud_0', startBeat: 0, lengthBeats: 4, offset: 0 } as never];
    const one = await cleanTrack(project, ids[0], audio, STRONG);
    const id = one.made[0].id;
    expect(vocalSources(one.project.tracks[0])).toEqual([id]);
    expect(one.project.audioAssets![id]).toMatchObject({ madeFrom: 'aud_0', madeBy: 'clean' });
    expect(one.made[0].pcm.channels[0].length).toBe(lead.length);
    expect(hasMadeAudio(one.project, one.project.tracks[0])).toBe(true);

    audio.set(id, one.made[0].pcm);
    const two = await cleanTrack(one.project, ids[0], audio, STRONG);
    expect(two.project.audioAssets![two.made[0].id].madeFrom).toBe('aud_0');
    expect(two.project.audioAssets![id]).toBeUndefined();

    const back = putBack(two.project, ids[0]);
    expect(vocalSources(back.tracks[0])).toEqual(['aud_0']);
    expect(Object.keys(back.audioAssets!)).toEqual(['aud_0']);
  });

  it('lines a recorded double up with the lead, inside its own clip', async () => {
    const loose = followTime([lead], SR, lead.length, (t) => t + 0.06 * Math.sin(1.3 * t));
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }, { name: 'Double', pcm: pcm(loose[0]) }]);
    const r = await lineUpTrack(project, ids[0], ids[1], audio, 1, { render });
    expect(r.after.averageMs).toBeLessThan(r.before.averageMs / 2);
    expect(r).toMatchObject({ clips: 1, skipped: 0, different: 0 });
    expect(r.project.tracks[0].clips).toEqual(project.tracks[0].clips);
    expect(r.project.tracks[1].clips[0]).toMatchObject({ offset: 0, audioBufferId: r.made[0].id });
  });

  it('moves nothing when the lines differ or the clip is stretched', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }, { name: 'Other', pcm: pcm(lead.slice().reverse()) }]);
    await expect(lineUpTrack(project, ids[0], ids[1], audio, 1, { render })).rejects.toThrow(/same line/);
    project.tracks[1].clips[0].timeStretch = 1.5;
    await expect(lineUpTrack(project, ids[0], ids[1], audio, 1, { render })).rejects.toThrow(/stretched/);
    await expect(lineUpTrack(project, ids[0], ids[0], audio, 1, { render })).rejects.toThrow(/different track/);
  });

  it('adds one pair of doubles, and replaces it the second time', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }, { name: 'Beat', pcm: pcm(lead) }]);
    const one = await doubleTrack(project, ids[0], audio);
    expect(one.project.tracks.map((t) => t.name)).toEqual(['Lead', 'Lead double L', 'Lead double R', 'Beat']);
    expect(one.project.tracks[1].pan).toBe(-0.75);
    const two = await doubleTrack(one.project, ids[0], audio);
    expect(two.project.tracks).toHaveLength(4);
    expect(Object.keys(two.project.audioAssets!)).toHaveLength(4);
  });

  it('says what to do when there is nothing to work on', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }]);
    project.tracks[0].clips = [];
    await expect(cleanTrack(project, ids[0], audio, STRONG)).rejects.toThrow(/Record or drop/);
    await expect(doubleTrack(project, ids[0], audio)).rejects.toThrow(/Record or drop/);
    await expect(finishVocal(project, ids[0], audio, finishDefaults('rap'))).rejects.toThrow(/Record or drop/);
    await expect(cleanTrack(project, 'nope', audio, STRONG)).rejects.toThrow(/Pick a recorded/);
  });

  it('keeps edits made elsewhere while it worked, and refuses when its own track changed', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead) }, { name: 'Beat', pcm: pcm(lead) }]);
    const r = await doubleTrack(project, ids[0], audio);
    const now = { ...project, title: 'New name', tracks: project.tracks.map((t) => (t.id === ids[1] ? { ...t, volume: -3 } : t)) };
    expect(canApplyMade(now, r.project, project)).toBe(true);
    const out = applyMade(now, r.project, project);
    expect(out.title).toBe('New name');
    expect(out.tracks.map((t) => t.name)).toEqual(['Lead', 'Lead double L', 'Lead double R', 'Beat']);
    expect(out.tracks[3].volume).toBe(-3);
    const c = await cleanTrack(project, ids[0], audio, STRONG);
    const moved = { ...project, tracks: project.tracks.map((t) => (t.id === ids[0] ? { ...t, volume: -9 } : t)) };
    expect(canApplyMade(moved, c.project, project)).toBe(false);
  });

  it('hands the listener only the bars it needs, at the same place in the song', () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(lead), offset: 1 }]);
    const span = { startBeat: 8, endBeat: 12 };
    const cut = onlySpan(project, ids[0], audio, span);
    const c = cut.project.tracks[0].clips[0];
    expect(c).toMatchObject({ startBeat: 6, lengthBeats: 7, offset: 0 });
    const x = cut.audio.get(c.audioBufferId!)!.channels[0];
    expect(x.length).toBe(3.5 * SR);
    // Beat 8 is 4 s in, 5 s into the file.
    expect(Array.from(x.slice(SR, SR + 50))).toEqual(Array.from(lead.slice(5 * SR, 5 * SR + 50)));
    project.tracks[0].clips[0].reversed = true;
    expect(onlySpan(project, ids[0], audio, span).project.tracks[0].clips[0].audioBufferId).toBe('aud_0');
  });

  it('listens where the singer is busiest', () => {
    const late = new Float32Array(SR * 40);
    late.set(lead, SR * 28);
    const { project, audio, ids } = song([{ name: 'Lead', pcm: pcm(late) }]);
    const s = busiestSpan(project, ids[0], audio, 8);
    expect(s.startBeat).toBeGreaterThanOrEqual(48);
    expect(s.endBeat - s.startBeat).toBe(16);
  });

  it('stops when asked', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(runVocalJob({ kind: 'double', channels: [lead], sampleRate: SR, side: 1 }, { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the finished sound', () => {
  const sr = 44100;
  const voice = sing(10, 7, sr);

  it('finds the S sounds, and none in a hum', () => {
    expect(findEsses(voice, sr)!.hz).toBeGreaterThan(6000);
    expect(findEsses(Float32Array.from({ length: sr * 3 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 200 * i) / sr)), sr)).toBeNull();
  });

  it('sets the devices from the take', () => {
    const plan = planVocalChain({ mono: voice, sampleRate: sr, sung: sungPitches({ channels: [voice], sampleRate: sr }) }, 'airy', { bpm: 120 }, { polish: true, space: true });
    expect(plan.devices.map((d) => d.type)).toEqual(['eq8', 'deesser', 'compressor', 'compressor', 'distortion', 'delay', 'reverb']);
    expect(plan.devices.every(isMadeDevice)).toBe(true);
    expect(plan.devices[0].params.b0f).toBeGreaterThanOrEqual(80);
    expect(plan.devices.find((d) => d.type === 'delay')!.params.time).toBe(0.25);
    const quieter = planVocalChain({ mono: voice.map((v) => v * 0.25), sampleRate: sr, sung: [200] }, 'airy', { bpm: 120 }, { polish: true, space: false });
    const at = (p: typeof plan) => Number(p.devices.find((d) => d.id === 'vx-level')!.params.threshold);
    expect(at(plan) - at(quieter)).toBeCloseTo(12, 0);
    expect(quieter.devices.some((d) => d.type === 'reverb')).toBe(false);
  });

  it('comes back as loud as it went in, keeps your own devices, and can be pressed twice', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: { channels: [voice], sampleRate: sr } }]);
    project.tracks[0].effectChain = [{ id: 'mine', type: 'chorus', name: 'Chorus', enabled: true, wet: 0.2, params: {} }];
    const o = { ...finishDefaults('natural'), clean: 'off' as const, tune: false };
    const steps: string[] = [];
    const one = await finishVocal(project, ids[0], audio, o, { render, onProgress: (l) => steps.push(l) });
    const chain = one.project.tracks[0].effectChain;
    expect(chain[0].id).toBe('mine');
    expect(chain.at(-1)).toMatchObject({ id: 'vx-out', params: { gain: 6 } });
    expect(one.afterLufs).toBeCloseTo(one.beforeLufs, 1);
    expect(steps.at(-1)).toBe('Done');
    const two = await finishVocal(one.project, ids[0], audio, o, { render });
    expect(two.project.tracks[0].effectChain.map((e) => e.id)).toEqual(chain.map((e) => e.id));
  });

  it('does the whole job, doubles included', async () => {
    const { project, audio, ids } = song([{ name: 'Lead', pcm: { channels: [voice], sampleRate: sr } }]);
    const r = await finishVocal(project, ids[0], audio, { ...finishDefaults('natural'), clean: 'strong', doubles: true }, { render });
    expect(r.project.tracks).toHaveLength(3);
    expect(r.project.tracks[0].effectChain[0].type).toBe('pitchCorrect');
    expect(r.project.tracks[0].role).toBe('vocal');
    expect(r.made.map((m) => m.id).sort()).toEqual(Object.keys(r.project.audioAssets!).filter((id) => id !== 'aud_0').sort());
    expect(r.notes.join(' ')).toMatch(/Tuned gently/);
  });
});

describe('S control', () => {
  it('splits the voice into halves that add back up to it', () => {
    const made: Array<{ type: string; Q: { value: number }; frequency: { value: number }; gain: { value: number } }> = [];
    const node = () => {
      const n = { type: '', Q: { value: 0 }, frequency: { value: 0 }, gain: { value: 1 }, connect: (t: unknown) => t, disconnect() {}, fftSize: 256, curve: null, getFloatTimeDomainData() {} };
      made.push(n);
      return n;
    };
    const ctx = { createGain: node, createBiquadFilter: node, createWaveShaper: node, createAnalyser: node } as unknown as BaseAudioContext;
    createDeesser(ctx, { freq: 6000 });
    const hp = made.find((n) => n.type === 'highpass')!;
    const lp = made.find((n) => n.type === 'lowpass' && n.frequency.value === 6000)!;
    // For these filters Q is in decibels, so 0.707 was never a Butterworth and the voice had a hole at the split.
    expect(hp.Q.value).toBe(lp.Q.value);
    const q = Math.pow(10, hp.Q.value / 20);
    expect(biquadMagnitude('highpass', 6000, q, 0, 6000, 48000)).toBeCloseTo(0.5, 2);
    expect(made.some((n) => n.gain.value === -1)).toBe(true);
  });
});

describe('working in the background', () => {
  type Msg = { data: unknown };
  class FakeWorker {
    static last: FakeWorker;
    static reply: (w: FakeWorker) => void = () => {};
    onmessage: ((e: Msg) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    ended = false;
    constructor() { FakeWorker.last = this; }
    postMessage() { queueMicrotask(() => FakeWorker.reply(this)); }
    terminate() { this.ended = true; }
  }
  const job = { kind: 'measure' as const, channels: [new Float32Array(10)], sampleRate: SR };
  afterEach(() => vi.unstubAllGlobals());

  it('passes progress and the answer back, and lets the worker go', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    FakeWorker.reply = (w) => { w.onmessage?.({ data: { type: 'progress', fraction: 0.5 } }); w.onmessage?.({ data: { type: 'done', result: { lufs: -9 } } }); };
    const seen: number[] = [];
    expect(await runVocalJob(job, { onProgress: (f) => seen.push(f) })).toEqual({ lufs: -9 });
    expect(seen).toEqual([0.5]);
    expect(FakeWorker.last.ended).toBe(true);
  });

  it('stops at once, and passes on a failure in words', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    FakeWorker.reply = () => {};
    const ctl = new AbortController();
    const going = runVocalJob(job, { signal: ctl.signal });
    ctl.abort();
    await expect(going).rejects.toThrow('Stopped');
    expect(FakeWorker.last.ended).toBe(true);
    FakeWorker.reply = (w) => w.onmessage?.({ data: { type: 'error', message: 'No voice here' } });
    await expect(runVocalJob(job)).rejects.toThrow('No voice here');
    FakeWorker.reply = (w) => w.onerror?.({ message: '' });
    await expect(runVocalJob(job)).rejects.toThrow(/stopped unexpectedly/);
  });

  it('the worker itself answers with the result or the reason', async () => {
    const said: Array<{ type: string; message?: string }> = [];
    const scope = { postMessage: (m: { type: string }) => said.push(m), onmessage: null as null | ((e: Msg) => void) };
    vi.stubGlobal('self', scope);
    await import('@/lib/daw/vocal/vocal.worker');
    scope.onmessage!({ data: { ...job, channels: [tone0()] } });
    scope.onmessage!({ data: { kind: 'clean', channels: null } });
    expect(said.map((m) => m.type)).toEqual(['done', 'error']);
  });

  it('reads a take once, and remembers it', async () => {
    let made = 0;
    vi.stubGlobal('Worker', class extends FakeWorker { constructor() { super(); made++; } });
    FakeWorker.reply = (w) => w.onmessage?.({ data: { type: 'analysis', result: { frames: [{ t: 0, hz: 220, conf: 0.9, rms: 1 }, { t: 0, hz: 110, conf: 0.9, rms: 1 }, { t: 0, hz: 90, conf: 0.1, rms: 1 }] } } });
    const take = { channels: [new Float32Array(4000)], sampleRate: SR };
    expect(await hearVoice(take)).toEqual([110, 220]);
    expect(await hearVoice(take)).toEqual([110, 220]);
    expect(sungPitches(take)).toEqual([110, 220]);
    expect(made).toBe(1);
  });
});

const tone0 = () => Float32Array.from({ length: SR }, (_, i) => 0.2 * Math.sin(i * 0.1));
