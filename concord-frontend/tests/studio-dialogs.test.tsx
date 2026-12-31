/** The Studio's dialogs as a person uses them: export, auto mix, versions and asking for an idea, plus tuning a vocal. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const h = vi.hoisted(() => ({
  toasts: [] as string[][], downloads: [] as string[], heard: [] as unknown[],
  exportProject: null as Any, autoMix: null as Any, post: null as Any, lens: null as Any, transport: {} as Any,
}));
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: string[]) => { h.toasts.push(a); } }));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ ctx: { sampleRate: 48000 }, setProject: (p: unknown) => h.heard.push(p), play: async () => 0, stop: () => {} }) }));
vi.mock('@/lib/daw/render', async (orig) => ({ ...(await orig() as object), exportProject: (...a: unknown[]) => h.exportProject(...a) }));
vi.mock('@/lib/daw/automix', async (orig) => ({ ...(await orig() as object), autoMixAndMaster: (...a: unknown[]) => h.autoMix(...a) }));
vi.mock('@/lib/daw/export-share', async (orig) => ({ ...(await orig() as object), downloadBlob: (n: string) => { h.downloads.push(n); }, canShareFiles: () => false, zipFiles: async () => new Blob(['z']) }));
vi.mock('@/lib/daw/studio-api', () => ({ studioTransport: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => h.transport[k](...a) }) }));
vi.mock('@/lib/api/client', async (orig) => ({ ...(await orig() as object), api: { post: (...a: unknown[]) => h.post(...a), patch: async () => ({}) }, lensRun: (...a: unknown[]) => h.lens(...a) }));

import { AskProducerDialog, AutoMixDialog, ExportDialog, VersionsDialog } from '@/components/studio/daw/Dialogs';
import { TuneVocal } from '@/components/studio/booth/TuneVocal';
import { assetMeta, createMidiClip, createProject, createTrack, defaultMasteringChain } from '@/lib/daw/project';
import { analyzeOffThread, loadCachedAnalysis, rememberAnalysis } from '@/lib/daw/pitch-edit-cache';
import { toServerDaw } from '@/lib/daw/persistence';
import type { DAWProject } from '@/lib/daw/types';

const report = { integratedLufs: -8.3, truePeakDbtp: -1, lra: 4, shortTermMaxLufs: -7, samplePeakDbfs: -1.1, seconds: 60 };
const file = (name: string) => ({ name, blob: new Blob(['x']), report });
const song = (): DAWProject => {
  const p = createProject('My song', 120);
  const t = createTrack('instrument', 0, { name: 'Keys' });
  t.clips = [createMidiClip(t, 0, 4)];
  p.tracks = [t];
  return p;
};
const none = () => new Map();

beforeEach(() => { h.toasts.length = 0; h.downloads.length = 0; h.heard.length = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('Export', () => {
  it('sends the matched loudness, hands over the file, and saves it to the library', async () => {
    const p = song();
    p.masteringChain = { ...defaultMasteringChain(true), loudnessTarget: -8.3, matchedTo: 'Ref' };
    h.exportProject = vi.fn(async (_p: unknown, _a: unknown, o: Any) => { o.onProgress('Rendering', 0.5); return { mix: file('mix.wav'), stems: [file('keys.wav')], gainDb: 0.2, limiterDb: -1 }; });
    h.post = vi.fn(async () => ({ data: { ok: true, dtuId: 'd1' } }));
    render(<ExportDialog project={p} getAudio={none} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('studio-export-stems'));
    fireEvent.click(screen.getByTestId('studio-export-run'));
    fireEvent.click(await screen.findByText('Download mix'));
    expect(h.exportProject.mock.calls[0][2]).toMatchObject({ target: { lufs: -8.3, ceilingDb: -1 }, stems: true, format: 'wav' });
    fireEvent.click(screen.getByTestId('studio-export-zip'));
    fireEvent.click(screen.getByText('keys.wav'));
    await waitFor(() => expect(h.downloads).toEqual(['mix.wav', 'keys.wav', 'mix_stems.zip']));
    fireEvent.click(screen.getByTestId('studio-save-library-run'));
    await screen.findByTestId('studio-save-library-done');
    expect(h.exportProject).toHaveBeenCalledTimes(1);
  });

  it('can be cancelled, and shows why a render or an upload failed', async () => {
    h.exportProject = (_p: unknown, _a: unknown, o: Any) => new Promise((_r, no) => o.signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' }))));
    render(<ExportDialog project={song()} getAudio={none} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('studio-export-run'));
    fireEvent.click(await screen.findByTestId('studio-export-cancel'));
    await screen.findByText('Export cancelled');
    h.exportProject = async () => { throw new Error('Out of memory'); };
    fireEvent.click(screen.getByTestId('studio-save-library-run'));
    await screen.findByText('Out of memory');
    await screen.findByText(/nothing to save yet/);
    h.exportProject = async () => ({ mix: file('mix.wav'), stems: [], gainDb: 0, limiterDb: 0 });
    h.post = async () => ({ data: { ok: false, error: 'Library is full' } });
    fireEvent.click(screen.getByTestId('studio-save-library-run'));
    await screen.findByText('Library is full');
  });
});

describe('Auto mix', () => {
  it('applies the mix, compares at the same level, and can put the old one back', async () => {
    const p = song();
    const mixed = { ...p, title: 'mixed' };
    h.autoMix = async (_p: unknown, _a: unknown, _t: unknown, say: Any) => { say('Measuring', 0.2); return { project: mixed, before: report, after: report, matchDb: 3, notes: ['Keys down 2 dB'] }; };
    const onApply = vi.fn(); const onRevert = vi.fn(); const onClose = vi.fn();
    render(<AutoMixDialog project={p} getAudio={none} onApply={onApply} onRevert={onRevert} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('studio-automix-run'));
    await screen.findByText('Keys down 2 dB');
    expect(onApply).toHaveBeenCalledWith(mixed);
    fireEvent.click(screen.getByTestId('studio-ab-before'));
    expect((h.heard.at(-1) as DAWProject).masterBus.volume).toBe(p.masterBus.volume + 3);
    fireEvent.click(screen.getByTestId('studio-ab-after'));
    expect(h.heard.at(-1)).toBe(p);
    fireEvent.click(screen.getByText('Revert'));
    expect(onRevert).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('says why when it cannot', async () => {
    h.autoMix = async () => { throw new Error('Nothing to hear'); };
    render(<AutoMixDialog project={song()} getAudio={none} onApply={() => {}} onRevert={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('studio-automix-run'));
    await screen.findByText('Nothing to hear');
  });
});

describe('Versions', () => {
  it('saves one, restores one, and passes a refusal on', async () => {
    const p = { ...song(), id: 'proj_1' };
    const saveNow = vi.fn(async () => {}); const onRestored = vi.fn(); const onClose = vi.fn();
    const rows = [{ id: 'v1', label: 'First pass', at: Date.now(), rev: 2 }];
    h.transport = { versions: async () => rows, snapshot: vi.fn(async () => {}), restore: async () => ({ id: 'proj_1', rev: 5, daw: toServerDaw(p as never) }) };
    render(<VersionsDialog project={p} saveNow={saveNow} onRestored={onRestored} onClose={onClose} />);
    await screen.findByText('First pass');
    fireEvent.change(screen.getByPlaceholderText(/Name this version/), { target: { value: 'Before drums' } });
    fireEvent.click(screen.getByTestId('studio-snapshot'));
    await waitFor(() => expect(h.toasts).toContainEqual(['success', 'Snapshot saved']));
    expect(h.transport.snapshot).toHaveBeenCalledWith('proj_1', 'Before drums');
    fireEvent.click(screen.getByText('Restore'));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(onRestored.mock.calls[0][1]).toBe(5);
    h.transport.restore = async () => null;
    fireEvent.click(screen.getByText('Restore'));
    await waitFor(() => expect(h.toasts).toContainEqual(['error', 'Version not found']));
  });
});

describe('Ask producer', () => {
  it('adds the idea as new tracks and cleans up after itself', async () => {
    const idea = song();
    h.lens = vi.fn(async () => ({ data: { ok: true, result: { project: { id: 'tmp' } } } }));
    h.transport = { get: async () => ({ id: 'tmp', rev: 1, daw: toServerDaw(idea as never) }) };
    const onAdd = vi.fn();
    render(<AskProducerDialog project={song()} onAddTracks={onAdd} onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/sad piano tune/), { target: { value: 'slow and sad' } });
    fireEvent.change(screen.getByPlaceholderText('Random'), { target: { value: '7' } });
    fireEvent.click(screen.getByText('Write an idea'));
    await waitFor(() => expect(h.lens.mock.calls.some((c: Any) => c[1] === 'project-delete' && c[2].id === 'tmp')).toBe(true));
    expect(onAdd.mock.calls[0][0].map((t: Any) => t.name)).toEqual(['Keys (idea)']);
    expect(h.lens.mock.calls[0][2]).toMatchObject({ prompt: 'slow and sad', seed: 7 });
    expect(h.lens.mock.calls[0][2]).not.toHaveProperty('genre');
  });

  it('passes a refusal on', async () => {
    h.lens = async () => ({ data: { ok: false, error: 'Not right now' } });
    render(<AskProducerDialog project={song()} onAddTracks={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByText('Write an idea'));
    await waitFor(() => expect(h.toasts).toContainEqual(['error', 'Not right now']));
  });
});

describe('Tune a vocal', () => {
  it('reads the take first, then tunes the song as it is by then', async () => {
    const SR = 16000;
    const p = createProject('Song', 120);
    p.key = 'A'; p.scale = 'major';
    const pcm = { channels: [Float32Array.from({ length: SR * 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 226 * i) / SR))], sampleRate: SR };
    const t = createTrack('audio', 0, { name: 'Lead' });
    t.clips = [{ ...createMidiClip(t, 0, 4), type: 'audio', midiNotes: undefined, looped: false, audioBufferId: 'a' }];
    p.tracks = [t];
    p.audioAssets = { a: assetMeta('a', 'Lead', pcm.channels, SR) };
    const audio = new Map([['a', pcm]]);
    const onProject = vi.fn();
    const { rerender } = render(<TuneVocal project={p} track={t} getAudio={() => audio} onProject={onProject} />);
    fireEvent.click(screen.getByTestId('booth-tune-hard'));
    // Renamed while the take was still being read.
    rerender(<TuneVocal project={{ ...p, title: 'Renamed' }} track={t} getAudio={() => audio} onProject={onProject} />);
    await waitFor(() => expect(onProject).toHaveBeenCalled());
    const next = onProject.mock.calls[0][0] as DAWProject;
    expect(next.title).toBe('Renamed');
    expect(next.tracks[0].effectChain[0].type).toBe('pitchCorrect');
    await waitFor(() => expect(screen.getByTestId('booth-tune-before').textContent).toMatch(/\d+¢/), { timeout: 8000 });
    expect(screen.getByTestId('booth-tune-note').textContent).toMatch(/Hard tune .* A major/);
    rerender(<TuneVocal project={next} track={next.tracks[0]} getAudio={() => audio} onProject={onProject} />);
    expect(screen.getByText(/On · hard/)).toBeTruthy();
  });
});

describe('Reading pitch in the background', () => {
  const answer = { version: 1, frames: [], notes: [], singleVoice: false, hopSec: 0.01 } as never;
  class W {
    static last: W; static mode = 'answer';
    onmessage: Any; onerror: Any; ended = false;
    constructor() { W.last = this; if (W.mode === 'none') throw new Error('no workers'); }
    postMessage() { queueMicrotask(() => { if (W.mode === 'answer') this.onmessage({ data: { type: 'analysis', result: answer } }); if (W.mode === 'broken') this.onerror(); }); }
    terminate() { this.ended = true; }
  }
  it('uses the worker, falls back when there is none or it breaks, and stops when told', async () => {
    vi.stubGlobal('Worker', W);
    const here = vi.fn(() => ({ version: 2 }) as never);
    const x = new Float32Array(8);
    expect(await analyzeOffThread(x, 8000, here)).toBe(answer);
    expect(here).not.toHaveBeenCalled();
    W.mode = 'broken';
    expect(await analyzeOffThread(x, 8000, here)).toEqual({ version: 2 });
    W.mode = 'none';
    expect(await analyzeOffThread(x, 8000, here)).toEqual({ version: 2 });
    W.mode = 'silent';
    const ctl = new AbortController();
    const going = analyzeOffThread(x, 8000, here, ctl.signal);
    ctl.abort();
    await expect(going).rejects.toMatchObject({ name: 'AbortError' });
    expect(W.last.ended).toBe(true);
    await expect(analyzeOffThread(x, 8000, here, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('remembers a reading for the next time', async () => {
    expect(await loadCachedAnalysis('never', 8000, 5)).toBeNull();
    await rememberAnalysis('take', 8000, 5, answer);
    expect(await loadCachedAnalysis('take', 8000, 5)).toBe(answer);
  });

  it('finds a reading kept on this device by an earlier visit', async () => {
    const rows = new Map<string, unknown>([['earlier', null]]);
    let made = false;
    const later = (r: Any, key = 'onsuccess') => { queueMicrotask(() => r[key]?.()); return r; };
    const db = {
      objectStoreNames: { contains: () => made },
      createObjectStore: () => { made = true; },
      transaction: () => {
        const tx: Any = { objectStore: () => ({ get: (k: string) => later({ result: rows.get(k) }), put: (v: unknown, k: string) => { rows.set(k, v); } }) };
        return later(tx, 'oncomplete');
      },
    };
    vi.stubGlobal('indexedDB', { open: () => { const r: Any = { result: db }; queueMicrotask(() => { r.onupgradeneeded(); r.onsuccess(); }); return r; } });
    await rememberAnalysis('stored', 8000, 5, answer);
    expect(made).toBe(true);
    const [key, value] = [...rows].at(-1)!;
    rows.set(key.replace('stored', 'visit'), value);
    expect(await loadCachedAnalysis('visit', 8000, 5)).toBe(answer);
    expect(await loadCachedAnalysis('unknown', 8000, 5)).toBeNull();
  });
});
