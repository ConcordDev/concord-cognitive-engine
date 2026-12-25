import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { unzipSync, strFromU8 } from 'fflate';
import { createBus, createMidiClip, createProject, createTrack, effect, defaultMasteringChain } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import {
  dryTrackProject, exportProject, loopRange, padToLength, rangeLabel, stemTrackIds,
} from '@/lib/daw/render';
import {
  canShareFiles, fetchLibraryFile, libraryFileName, shareFiles, uniqueNames, zipFiles,
} from '@/lib/daw/export-share';
import { ExportDialog, effectiveExportRate, kHz } from '@/components/studio/daw/Dialogs';
import { LibraryRow } from '@/components/studio/daw/BrowserPanel';

// Record what each offline render was asked to play.
const renders: { only: string[] | null | undefined; tracks: DAWTrack[] }[] = [];
vi.mock('@/lib/daw/graph', async (orig) => {
  const real = await orig<typeof import('@/lib/daw/graph')>();
  class RecordingGraph extends real.ProjectGraph {
    private only: string[] | null | undefined;
    constructor(ctx: BaseAudioContext, opts: ConstructorParameters<typeof real.ProjectGraph>[1]) {
      super(ctx, opts);
      this.only = opts?.onlyTrackIds;
    }
    sync(p: DAWProject) {
      renders.push({ only: this.only, tracks: p.tracks });
      return super.sync(p);
    }
  }
  return { ...real, ProjectGraph: RecordingGraph };
});

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ ctx: { sampleRate: 48000 }, getBeat: () => 0, isPlaying: false, subscribe: () => () => {} }),
}));

// ── A fake offline audio context: every node is a no-op, the render is a quiet constant ──
function param(v = 0) {
  return { value: v, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, cancelAndHoldAtTime() {} };
}
const PARAMS = new Set(['gain', 'pan', 'delayTime', 'frequency', 'Q', 'detune', 'threshold', 'ratio', 'attack', 'release', 'knee', 'playbackRate', 'offset']);
function fakeNode() {
  const store: Record<string | symbol, unknown> = { reduction: 0 };
  return new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'connect') return (t: unknown) => t;
      if (prop === 'disconnect' || prop === 'start' || prop === 'stop' || prop === 'addEventListener' || prop === 'removeEventListener') return () => {};
      if (typeof prop === 'string' && PARAMS.has(prop)) { target[prop] = param(prop === 'gain' ? 1 : 0); return target[prop]; }
      return undefined;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}
class FakeOffline {
  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
  currentTime = 0;
  destination = fakeNode();
  createBuffer(ch: number, len: number, rate: number) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: (i: number) => data[i], copyToChannel: (src: Float32Array, i: number) => data[i].set(src.subarray(0, len)) };
  }
  async startRendering() {
    const data = Array.from({ length: this.channels }, () => new Float32Array(this.length).fill(0.01));
    return { numberOfChannels: this.channels, length: this.length, sampleRate: this.sampleRate, getChannelData: (i: number) => data[i] };
  }
}
const ctxProxy = (C: typeof FakeOffline) => new Proxy(C, {
  construct(target, args: [number, number, number]) {
    const inst = new target(...args);
    return new Proxy(inst, {
      get(t, prop) {
        if (prop in t) return (t as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof prop === 'string' && prop.startsWith('create')) return () => fakeNode();
        return undefined;
      },
    });
  },
});

// clipBeats sets how long the clips run (16 beats = 8 s at 120 BPM, plus the
// 2.5 s tail). Tests that check routing rather than duration use a short song:
// every render is real sample-by-sample work, slow under coverage.
function song(clipBeats = 16): { p: DAWProject; lead: DAWTrack; bass: DAWTrack; verb: DAWTrack; group: DAWTrack } {
  const p = createProject('Night Drive', 120);
  const verb = createBus(1, 'Reverb');
  const group = createBus(2, 'Synth Group');
  const leadBase = createTrack('midi', 0, { name: 'Lead' });
  const lead: DAWTrack = {
    ...leadBase,
    outputTarget: group.id,
    sendLevels: { [verb.id]: -10 },
    effectChain: [effect('filter', 'Filter', { frequency: 2000, resonance: 0.7 }, 1, 'fx-1')],
    clips: [createMidiClip(leadBase, 0, clipBeats, [{ id: 'n1', pitch: 60, startBeat: 0, duration: 1, velocity: 100 }] as never)],
  };
  const bassBase = createTrack('midi', 3, { name: 'Bass' });
  const bass: DAWTrack = { ...bassBase, clips: [createMidiClip(bassBase, 0, clipBeats)] };
  return {
    p: { ...p, tracks: [lead, bass, verb, group], transport: { ...p.transport, loopStart: 16, loopEnd: 32 } },
    lead, bass, verb, group,
  };
}

describe('export range', () => {
  it('offers the loop as a range and names it in bars', () => {
    const { p } = song();
    const r = loopRange(p)!;
    expect(r).toEqual({ startBeat: 16, endBeat: 32 });
    expect(rangeLabel(p, r)).toBe('bars 5-8');
    expect(rangeLabel(p, { startBeat: 0, endBeat: 4 })).toBe('bar 1');
  });

  it('has no loop range when the loop is empty', () => {
    const { p } = song();
    expect(loopRange({ ...p, transport: { ...p.transport, loopStart: 8, loopEnd: 8 } })).toBeNull();
  });
});

describe('stems', () => {
  it('a dry stem has no effects, no sends and goes straight to the master', () => {
    const { p, lead, bass } = song();
    const dry = dryTrackProject(p, lead.id);
    const t = dry.tracks.find((x) => x.id === lead.id)!;
    expect(t.effectChain).toEqual([]);
    expect(t.sendLevels).toEqual({});
    expect(t.outputTarget).toBe('master');
    expect(dry.tracks.find((x) => x.id === bass.id)).toBe(bass);
    expect(p.tracks[0].effectChain).toHaveLength(1);
  });

  it('a wet stem lets through the group bus it plays into and the reverb it sends to', () => {
    const { p, lead, bass, verb, group } = song();
    expect(new Set(stemTrackIds(p, lead.id, 'wet'))).toEqual(new Set([lead.id, group.id, verb.id]));
    expect(stemTrackIds(p, bass.id, 'wet')).toEqual([bass.id]);
    expect(stemTrackIds(dryTrackProject(p, lead.id), lead.id, 'dry')).toEqual([lead.id]);
  });

  it('pads a short stem with silence to the mix length', () => {
    const a = { sampleRate: 48000, channels: [new Float32Array([1, 2]), new Float32Array([3, 4])] };
    const out = padToLength(a, 5);
    expect(Array.from(out.channels[0])).toEqual([1, 2, 0, 0, 0]);
    expect(padToLength(a, 2)).toBe(a);
  });
});

describe('exportProject', () => {
  const saved = (globalThis as Record<string, unknown>).OfflineAudioContext;
  beforeEach(() => { renders.length = 0; (globalThis as Record<string, unknown>).OfflineAudioContext = ctxProxy(FakeOffline); });
  afterEach(() => { (globalThis as Record<string, unknown>).OfflineAudioContext = saved; });

  it('renders only the loop when asked, and names the file for it', async () => {
    const { p } = song();
    const whole = await exportProject(p, new Map(), { format: 'wav', bitDepth: 24, sampleRate: 44100, target: null, stems: false });
    const loop = await exportProject(p, new Map(), { format: 'wav', bitDepth: 24, sampleRate: 44100, target: null, stems: false, range: { startBeat: 4, endBeat: 12 } });
    expect(loop.mix.name).toBe('Night_Drive_bars_2-3.wav');
    expect(whole.mix.name).toBe('Night_Drive.wav');
    // 16 beats at 120 BPM is 8 s plus the 2.5 s tail; the 8-beat range is 4 s plus the tail.
    const header = 44;
    const secs = (b: Blob) => (b.size - header) / (44100 * 2 * 3);
    expect(secs(whole.mix.blob)).toBeCloseTo(8 + 2.5, 1);
    expect(secs(loop.mix.blob)).toBeCloseTo(4 + 2.5, 1);
    expect(renders.at(-1)).toBeTruthy();
  });

  it('wet stems play through their buses, dry stems play the bare track, and all stems are one length', async () => {
    const { p, lead, verb, group } = song(2);
    const wet = await exportProject(p, new Map(), { format: 'wav', bitDepth: 16, sampleRate: 44100, target: null, stems: true });
    const leadRender = renders.find((r) => r.only?.includes(lead.id));
    expect(new Set(leadRender!.only)).toEqual(new Set([lead.id, group.id, verb.id]));
    expect(wet.stems.map((s) => s.name)).toEqual(['Night_Drive_01_Lead.wav', 'Night_Drive_02_Bass.wav']);
    expect(new Set(wet.stems.map((s) => s.blob.size)).size).toBe(1);

    renders.length = 0;
    const dry = await exportProject(p, new Map(), { format: 'wav', bitDepth: 16, sampleRate: 96000, target: null, stems: true, stemMode: 'dry' });
    const dryLead = renders.find((r) => r.only?.includes(lead.id))!;
    expect(dryLead.only).toEqual([lead.id]);
    const t = dryLead.tracks.find((x) => x.id === lead.id)!;
    expect(t.effectChain).toEqual([]);
    expect(t.outputTarget).toBe('master');
    expect(dry.stems[0].name).toBe('Night_Drive_01_Lead_dry.wav');
    const head = new DataView(await dry.mix.blob.arrayBuffer());
    expect(head.getUint32(24, true)).toBe(96000);
  });
});

describe('zip and share', () => {
  it('zips the mix and stems into one file with unique names', async () => {
    expect(uniqueNames(['a.wav', 'b.wav', 'a.wav', 'a.wav'])).toEqual(['a.wav', 'b.wav', 'a (2).wav', 'a (3).wav']);
    const zip = await zipFiles([{ name: 'mix.wav', blob: new Blob(['mix']) }, { name: 'stem.wav', blob: new Blob(['stem']) }]);
    expect(zip.type).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['mix.wav', 'stem.wav']);
    expect(strFromU8(files['stem.wav'])).toBe('stem');
  });

  it('uses the share sheet only where the browser can share files', async () => {
    const f = [{ name: 'mix.mp3', blob: new Blob(['x'], { type: 'audio/mpeg' }) }];
    expect(canShareFiles(f, {} as Navigator)).toBe(false);
    expect(await shareFiles(f, 'Song', {} as Navigator)).toBe('unsupported');

    const share = vi.fn().mockResolvedValue(undefined);
    const nav = { canShare: () => true, share } as unknown as Navigator;
    expect(await shareFiles(f, 'Song', nav)).toBe('shared');
    const arg = share.mock.calls[0][0] as ShareData;
    expect(arg.title).toBe('Song');
    expect(arg.files?.[0].name).toBe('mix.mp3');

    const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
    const nav2 = { canShare: () => true, share: vi.fn().mockRejectedValue(abort) } as unknown as Navigator;
    expect(await shareFiles(f, 'Song', nav2)).toBe('cancelled');
  });

  it('sample rates: 88.2 and 96 kHz for WAV and FLAC, MP3 falls back to 44.1 or 48', () => {
    expect(kHz(88200)).toBe('88.2 kHz');
    expect(kHz(48000)).toBe('48 kHz');
    expect(effectiveExportRate('wav', 96000)).toBe(96000);
    expect(effectiveExportRate('mp3', 96000)).toBe(48000);
    expect(effectiveExportRate('mp3', 88200)).toBe(44100);
    expect(effectiveExportRate('mp3', 44100)).toBe(44100);
  });
});

function fakeResponse(body: string, status: number, type?: string): Response {
  const headers = new Map<string, string>(type ? [['content-type', type]] : []);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k.toLowerCase()) ?? null },
    blob: async () => new Blob([body], type ? { type } : undefined),
  } as unknown as Response;
}

describe('library files', () => {
  it('names a download from the server header, else from the title and type', () => {
    expect(libraryFileName('Beat', 'audio/wav', 'attachment; filename="beat_v2.wav"')).toBe('beat_v2.wav');
    expect(libraryFileName('Beat', 'audio/wav', "attachment; filename*=UTF-8''Caf%C3%A9.flac")).toBe('Café.flac');
    expect(libraryFileName('My Mix', 'audio/mpeg; charset=binary', null)).toBe('My Mix.mp3');
    expect(libraryFileName('a/b:c', 'application/octet-stream', null)).toBe('abc');
  });

  it('fetches the file with the session and reports a missing one plainly', async () => {
    const ok = vi.fn().mockResolvedValue(fakeResponse('RIFF', 200, 'audio/wav'));
    const file = await fetchLibraryFile({ id: 'd1', title: 'Hook', kind: 'audio', bpm: 90, key: null, url: '/api/artifact/d1/download' }, ok);
    expect(ok).toHaveBeenCalledWith('/api/artifact/d1/download', { credentials: 'include' });
    expect(file.name).toBe('Hook.wav');
    const missing = vi.fn().mockResolvedValue(fakeResponse('', 404));
    await expect(fetchLibraryFile({ id: 'd2', title: 'Gone', kind: 'audio', bpm: null, key: null, url: '/x' }, missing)).rejects.toThrow('"Gone" has no file on the server.');
    await expect(fetchLibraryFile({ id: 'd3', title: 'Empty', kind: 'audio', bpm: null, key: null, url: null })).rejects.toThrow('no audio file');
  });

  it('a library row places the sound on click and downloads it from its own button', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(fakeResponse('ID3', 200, 'audio/mpeg'));
    const created: HTMLAnchorElement[] = [];
    const origCreate = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'a') { created.push(el as HTMLAnchorElement); (el as HTMLAnchorElement).click = () => {}; }
      return el;
    }) as typeof document.createElement);
    const urlApi = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
    const prev = { c: urlApi.createObjectURL, r: urlApi.revokeObjectURL };
    urlApi.createObjectURL = () => 'blob:x';
    urlApi.revokeObjectURL = () => {};
    try {
      const onPlace = vi.fn();
      const item = { id: 'd1', title: 'Hook', kind: 'audio', bpm: 90, key: null, url: '/api/artifact/d1/download' };
      render(<LibraryRow item={item} onPlace={onPlace} />);
      fireEvent.click(screen.getByTestId('studio-browser-sound'));
      expect(onPlace).toHaveBeenCalledWith(item);
      fireEvent.click(screen.getByRole('button', { name: 'Download Hook' }));
      await waitFor(() => expect(created.some((a) => a.download === 'Hook.mp3')).toBe(true));
      expect(onPlace).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Share Hook' })).toBeTruthy();
    } finally {
      fetchSpy.mockRestore();
      createSpy.mockRestore();
      urlApi.createObjectURL = prev.c;
      urlApi.revokeObjectURL = prev.r;
    }
  });

  it('a sound with no file has no download or share button', () => {
    render(<LibraryRow item={{ id: 'd9', title: 'Idea', kind: 'midi', bpm: null, key: null, url: null }} onPlace={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Download Idea' })).toBeNull();
  });
});

describe('export dialog', () => {
  it('offers high sample rates for WAV, only 44.1 and 48 for MP3, the loop range and dry stems', () => {
    const { p } = song();
    render(<ExportDialog project={p} getAudio={() => new Map()} onClose={() => {}} />);
    const rate = screen.getByTestId('studio-export-rate') as HTMLSelectElement;
    expect(Array.from(rate.options).map((o) => o.value)).toEqual(['44100', '48000', '88200', '96000']);
    const range = screen.getByTestId('studio-export-range') as HTMLSelectElement;
    expect(Array.from(range.options).map((o) => o.textContent)).toEqual(['Whole song', 'Loop (bars 5-8)']);
    fireEvent.change(rate, { target: { value: '96000' } });
    fireEvent.change(screen.getByTestId('studio-export-format'), { target: { value: 'mp3' } });
    const mp3Rate = screen.getByTestId('studio-export-rate') as HTMLSelectElement;
    expect(Array.from(mp3Rate.options).map((o) => o.value)).toEqual(['44100', '48000']);
    expect(mp3Rate.value).toBe('48000');
    expect(screen.queryByTestId('studio-export-stem-mode')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-export-stems'));
    expect((screen.getByTestId('studio-export-stem-mode') as HTMLSelectElement).options[1].textContent).toMatch(/^Dry/);
  });

  it('greys out the loop range when no loop is set', () => {
    const { p } = song();
    render(<ExportDialog project={{ ...p, transport: { ...p.transport, loopStart: 0, loopEnd: 0 } }} getAudio={() => new Map()} onClose={() => {}} />);
    const loop = (screen.getByTestId('studio-export-range') as HTMLSelectElement).options[1];
    expect(loop.disabled).toBe(true);
    expect(loop.textContent).toBe('Loop (set a loop first)');
  });

  it('offers the loudness of the song it was mastered to, already picked', () => {
    const p = createProject('x');
    p.masteringChain = { ...defaultMasteringChain(true), loudnessTarget: -8.3, matchedTo: 'My favourite' };
    render(<ExportDialog project={p} getAudio={() => new Map()} onClose={() => {}} />);
    const sel = screen.getByTestId('studio-export-target') as HTMLSelectElement;
    expect(sel.selectedOptions[0].textContent).toBe('As mastered to My favourite (-8.3 LUFS, -1 dBTP)');
  });
});
