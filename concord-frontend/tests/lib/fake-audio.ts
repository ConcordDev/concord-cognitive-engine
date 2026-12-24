/** A Web Audio stand-in that remembers what was played, for sound engine tests. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Started { rate: number; at: number; offset: number; stop?: number; loop: boolean; loopStart: number; loopEnd: number; gain: number; buffer: unknown }

export interface FakeParam { value: number; calls: Array<[string, number, number?]> }
export const fakeParam = (v = 0): FakeParam & Record<string, unknown> => {
  const p = { value: v, calls: [] as FakeParam['calls'] } as FakeParam & Record<string, unknown>;
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) p[m] = (value: number, t: number) => { p.calls.push([m, value, t]); if (m === 'setValueAtTime') p.value = value; return p; };
  p.cancelScheduledValues = () => p;
  return p;
};

export const buffer = (channels: number, length: number, sampleRate: number) => {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i: number) => data[i], copyToChannel: (s: Float32Array, i: number) => data[i].set(s.subarray(0, length)) };
};

/** Every node a player makes, in order. `played` lists each recording started. */
export function fakeContext(sampleRate = 48000, decode?: (bytes: ArrayBuffer) => ReturnType<typeof buffer>) {
  const played: Array<Record<string, any>> = [];
  const nodes: Array<Record<string, any>> = [];
  const make = (kind: string, extra: Record<string, unknown> = {}) => {
    const n: Record<string, any> = { kind, to: [] as unknown[], connect(t: unknown) { n.to.push(t); return t; }, disconnect(t?: unknown) { n.to = t === undefined ? [] : n.to.filter((x: unknown) => x !== t); }, addEventListener() {}, ...extra };
    nodes.push(n);
    return n;
  };
  const ctx = {
    sampleRate,
    currentTime: 0,
    state: 'running',
    destination: make('out'),
    played,
    nodes,
    decoded: 0,
    async decodeAudioData(bytes: ArrayBuffer) { ctx.decoded++; return decode ? decode(bytes) : buffer(1, sampleRate * 4, sampleRate); },
    createBuffer: buffer,
    createGain: () => make('gain', { gain: fakeParam(1) }),
    createBiquadFilter: () => make('filter', { frequency: fakeParam(350), Q: fakeParam(1), gain: fakeParam(0), type: '' }),
    createStereoPanner: () => make('pan', { pan: fakeParam(0) }),
    createWaveShaper: () => make('shape', { curve: null, oversample: '' }),
    createOscillator: () => make('osc', { frequency: fakeParam(440), detune: fakeParam(0), start() {}, stop() {} }),
    baseLatency: 0,
    async resume() { ctx.state = 'running'; },
    createChannelSplitter: () => make('split'),
    createChannelMerger: () => make('merge'),
    createConvolver: () => make('convolver', { buffer: null, normalize: true }),
    createDelay: () => make('delay', { delayTime: fakeParam(0) }),
    createDynamicsCompressor: () => make('compressor', { threshold: fakeParam(-24), knee: fakeParam(30), ratio: fakeParam(12), attack: fakeParam(0.003), release: fakeParam(0.25), reduction: 0 }),
    /** `level` is what every sample of the window reads. */
    createAnalyser: () => {
      const n = make('analyser', { fftSize: 2048, smoothingTimeConstant: 0.8, level: 0 });
      Object.defineProperty(n, 'frequencyBinCount', { get: () => n.fftSize / 2 });
      n.getFloatTimeDomainData = (a: Float32Array) => a.fill(n.level);
      n.getFloatFrequencyData = (a: Float32Array) => a.fill(-60);
      return n;
    },
    createBufferSource() {
      const n = make('source', { buffer: null, loop: false, loopStart: 0, loopEnd: 0, playbackRate: fakeParam(1), detune: fakeParam(0), onended: null });
      n.start = (at = 0, offset = 0, dur?: number) => { n.at = at; n.offset = offset; n.dur = dur; played.push(n); };
      n.stop = (at?: number) => { n.stopAt = at; };
      return n;
    },
  };
  return ctx;
}
/** Whether sound can get from one node to another. */
export function reaches(from: unknown, to: unknown, seen = new Set<unknown>()): boolean {
  if (from === to) return true;
  if (!from || seen.has(from)) return false;
  seen.add(from);
  return ((from as { to?: unknown[] }).to || []).some((n) => reaches(n, to, seen));
}
export type FakeContext = ReturnType<typeof fakeContext>;

/** The shipped sound banks, read from disk as the page would fetch them. */
export const readBank = async (url: string): Promise<ArrayBuffer> => {
  const b = readFileSync(join(__dirname, '../../public', url.split('?')[0]));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
