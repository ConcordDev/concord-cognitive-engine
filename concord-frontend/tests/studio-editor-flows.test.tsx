/**
 * The studio editor's own flows, with its panels stubbed out: bringing a song
 * in and splitting it into stems, the three rooms, recording a take, the
 * keyboard, and the drops and edits its panels hand back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import React from 'react';

type Props = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const h = vi.hoisted(() => {
  const props: Record<string, Props> = {};
  const audio = new Map<string, { channels: Float32Array[]; sampleRate: number }>();
  const src = { buffer: null as unknown, connect: () => ({ connect: () => {} }), start: () => {}, stop: () => {}, onended: null as null | (() => void) };
  const engine = {
    isPlaying: false,
    setMetronome: () => {},
    setMode: () => {},
    stop: () => {},
    seek: () => {},
    getBeat: () => 2,
    play: async () => 1,
    resume: async () => {},
    setAudio: (id: string, a: { channels: Float32Array[]; sampleRate: number }) => { audio.set(id, a); },
    hasAudio: (id: string) => audio.has(id),
    audioMap: () => audio,
    previewNote: () => {},
    launchClip: async () => {},
    stopTrackClip: () => {},
    launchScene: async () => {},
    masterRmsDb: () => -20,
    referenceControl: {},
    ctx: {
      sampleRate: 8000,
      destination: {},
      decodeAudioData: async (_buf: ArrayBuffer) => {
        const n = 8000 * 9;
        const ch = new Float32Array(n);
        for (let i = 0; i < n; i++) ch[i] = i % 4000 < 200 ? 0.8 : 0; // a click every half second
        return { numberOfChannels: 1, duration: 9, sampleRate: 8000, getChannelData: () => ch };
      },
      createBuffer: () => ({ copyToChannel: () => {} }),
      createBufferSource: () => src,
      createGain: () => ({ gain: { value: 1 }, connect: () => ({}) }),
    },
  };
  const rec = {
    state: { prefs: { countInBars: 0 }, open: false, error: null as string | null },
    isOpen: () => rec.state.open,
    openInput: async () => { rec.state.open = true; return true; },
    start: () => true,
    stop: () => ({ channels: [new Float32Array(16000)], sampleRate: 8000, startTime: 1 }) as unknown,
    setPrefs: async () => {},
    getLevel: () => ({ rmsDb: -40 }),
  };
  return {
    props,
    audio,
    src,
    engine,
    rec,
    toast: (() => {}) as (...a: unknown[]) => void,
    saveNow: (() => Promise.resolve()) as () => Promise<void>,
    saved: (async () => true) as () => Promise<boolean>,
    soundQueue: (async () => []) as (...a: unknown[]) => Promise<unknown[]>,
    collect: (async () => {}) as () => Promise<void>,
    undo: () => {},
    redo: () => {},
    runStemSplit: (async () => []) as (...a: unknown[]) => Promise<unknown[]>,
    downloadAudio: (async () => new ArrayBuffer(8)) as (...a: unknown[]) => Promise<ArrayBuffer | null>,
    putAudio: (async () => {}) as (...a: unknown[]) => Promise<void>,
    keepBreakdown: (async () => ({})) as (...a: unknown[]) => Promise<unknown>,
  };
});

const { stub } = vi.hoisted(() => ({
  stub: (name: string) => (p: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    h.props[name] = p;
    return <div data-testid={`stub-${name}`}>{p.children}</div>;
  },
}));

vi.mock('@/components/studio/booth/boothFonts', () => ({ boothFontVars: '' }));
vi.mock('@/components/studio/booth/booth.css', () => ({}));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => h.engine }));
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: unknown[]) => h.toast(...a) }));
vi.mock('@/lib/daw/audio-store', () => ({ putAudio: (...a: unknown[]) => h.putAudio(...a) }));
vi.mock('@/lib/daw/studio-api', () => ({ studioTransport: { downloadAudio: (...a: unknown[]) => h.downloadAudio(...a) }, browserLocalStore: {}, soundQueue: (...a: unknown[]) => h.soundQueue(...a) }));
vi.mock('@/hooks/useSmartPolling', () => ({ useSmartPolling: (f: () => Promise<void>, _ms: number, o: { enabled: boolean }) => { h.collect = o.enabled ? f : async () => {}; } }));
vi.mock('@/lib/daw/persistence', () => ({ resolveAudio: async () => ({ audio: new Map(), missing: [] }) }));
vi.mock('@/lib/daw/quiet-music', () => ({ quietSiteMusic: async () => {} }));
vi.mock('@/lib/daw/wav', () => ({ decodeWav: () => ({ channels: [new Float32Array(800)], sampleRate: 8000 }) }));
vi.mock('@/lib/daw/stem-split', async (orig) => ({ ...(await orig<object>()), runStemSplit: (...a: unknown[]) => h.runStemSplit(...a) }));
vi.mock('@/lib/daw/keep-breakdown', async (orig) => ({ ...(await orig<object>()), keepBreakdown: (...a: unknown[]) => h.keepBreakdown(...a) }));
vi.mock('@/lib/daw/record-plan', () => ({
  recordingStartBeat: () => ({ startBeat: 0 }),
  alignCapture: (a: { channels: Float32Array[] }) => ({ channels: a.channels, startBeat: 0 }),
  planRecording: (a: { channels: Float32Array[] }) => ({ pieces: [{ channels: a.channels, startBeat: 0, lengthBeats: 4 }] }),
}));
vi.mock('@/components/studio/daw/useStudioProject', () => ({
  useStudioProject: (initial: Props) => {
    const [project, setProject] = React.useState(initial);
    return {
      project,
      edit: (fn: (p: Props) => Props) => setProject((p: Props) => fn(p)),
      replace: (fn: (p: Props) => Props) => setProject((p: Props) => fn(p)),
      saved: () => h.saved(),
      saveNow: () => {
        setProject((p: Props) => ({ ...p, audioAssets: Object.fromEntries(Object.entries(p.audioAssets || {}).map(([k, v]) => [k, { ...(v as object), uploaded: true }])) }));
        return h.saveNow();
      },
      undo: () => h.undo(),
      redo: () => h.redo(),
      steps: () => [],
      undoTo: () => {},
      canUndo: true,
      canRedo: false,
      save: { status: 'saved' },
      load: (p: Props) => setProject(p),
    };
  },
}));
vi.mock('@/components/studio/daw/useInputRecorder', () => ({ useInputRecorder: () => h.rec }));
vi.mock('@/components/studio/daw/engine-hooks', () => ({ useTransportState: () => ({ state: 'stopped', launched: {} }) }));
vi.mock('@/components/studio/daw/useAutomationWrite', () => ({ useAutomationWrite: (edit: unknown) => edit }));
vi.mock('@/components/studio/daw/useTakeLane', () => ({ useTakeLane: () => ({ audition: null, onAudition: () => {}, onSwipe: () => {}, onRename: () => {}, onDelete: () => {}, onStar: () => {}, onCycle: () => {}, onFlatten: async () => {} }) }));
vi.mock('@/components/studio/daw/TransportBar', () => ({ TransportBar: stub('TransportBar') }));
vi.mock('@/components/studio/daw/ArrangeView', () => ({ ArrangeView: stub('ArrangeView') }));
vi.mock('@/components/studio/daw/SessionGrid', () => ({ SessionGrid: stub('SessionGrid') }));
vi.mock('@/components/studio/daw/MidiClipPane', () => ({ MidiClipPane: stub('MidiClipPane') }));
vi.mock('@/components/studio/daw/EditorDock', () => ({ EditorDock: stub('EditorDock') }));
vi.mock('@/components/studio/daw/DevicePanel', () => ({ DevicePanel: stub('DevicePanel') }));
vi.mock('@/components/studio/daw/MixerPanel', () => ({ MixerPanel: stub('MixerPanel'), MASTER_ID: '__master__' }));
vi.mock('@/components/studio/daw/Inspector', () => ({ Inspector: stub('Inspector'), MasterPanel: stub('MasterPanel') }));
vi.mock('@/components/studio/daw/BrowserPanel', () => ({ BrowserPanel: stub('BrowserPanel') }));
vi.mock('@/components/studio/daw/Dialogs', () => ({ ExportDialog: stub('ExportDialog'), AutoMixDialog: stub('AutoMixDialog'), VersionsDialog: stub('VersionsDialog'), AskProducerDialog: stub('AskProducerDialog') }));
vi.mock('@/components/studio/daw/AudioClipPane', () => ({ AudioClipPane: stub('AudioClipPane') }));
vi.mock('@/components/studio/daw/PublishDialog', () => ({ PublishDialog: stub('PublishDialog') }));
vi.mock('@/components/studio/CollabPanel', () => ({ CollabPanel: stub('CollabPanel') }));
vi.mock('@/components/studio/StudioKeepMenu', () => ({ StudioKeepMenu: stub('StudioKeepMenu') }));
vi.mock('@/components/studio/ArrangementSketch', () => ({ ArrangementSketch: stub('ArrangementSketch') }));
vi.mock('@/components/studio/booth/SongSections', () => ({ SongSections: stub('SongSections') }));
vi.mock('@/components/studio/booth/LyricsPad', () => ({ LyricsPad: stub('LyricsPad') }));
vi.mock('@/components/studio/booth/Tuner', () => ({ Tuner: stub('Tuner') }));
vi.mock('@/components/studio/booth/TuneVocal', () => ({ TuneVocal: stub('TuneVocal') }));
vi.mock('@/components/studio/booth/FinishVocal', () => ({ FinishVocal: stub('FinishVocal') }));
vi.mock('@/components/studio/booth/MatchMaster', () => ({ MatchMaster: stub('MatchMaster') }));
vi.mock('@/components/studio/booth/VuMeter', () => ({ VuMeter: stub('VuMeter') }));
vi.mock('@/components/studio/booth/MidiLearn', () => ({ MidiLearn: stub('MidiLearn') }));
vi.mock('@/components/studio/booth/ChainShelf', () => ({ ChainShelf: stub('ChainShelf') }));
vi.mock('@/components/studio/booth/GroovePicker', () => ({ GroovePicker: stub('GroovePicker') }));
vi.mock('@/components/studio/booth/MasterLoudness', () => ({ MasterLoudness: stub('MasterLoudness') }));
vi.mock('@/components/studio/booth/ReferenceAB', () => ({ ReferenceAB: stub('ReferenceAB') }));
vi.mock('@/components/studio/booth/SpectrumAnalyzer', () => ({ SpectrumAnalyzer: stub('SpectrumAnalyzer') }));
vi.mock('@/components/studio/booth/ScoreWorld', () => ({ ScoreWorld: stub('ScoreWorld') }));

import { StudioEditor } from '@/components/studio/daw/Editor';
import { buildTemplate } from '@/lib/daw/templates';
import { createTrack } from '@/lib/daw/project';
import * as ops from '@/components/studio/daw/ops';

const toasts: unknown[][] = [];
const P = (name: string) => h.props[name];
const project = (p: Props = {}) => ({ ...buildTemplate('empty'), id: 'proj_1', ...p }) as never;
const song = (name = 'Naz.mp3') => new File([new Uint8Array(16)], name, { type: 'audio/mpeg' });
const current = () => (P('ArrangeView') ?? P('MixerPanel')).project as Props;

beforeEach(() => {
  for (const k of Object.keys(h.props)) delete h.props[k];
  h.audio.clear();
  toasts.length = 0;
  h.toast = (...a: unknown[]) => { toasts.push(a); };
  h.rec.state = { prefs: { countInBars: 0 }, open: false, error: null };
  h.engine.isPlaying = false;
  localStorage.clear();
  window.history.replaceState(null, '', '/lenses/studio?room=produce');
  h.runStemSplit = async (...a: unknown[]) => {
    const opts = a[2] as { onState?: (j: unknown) => void };
    opts.onState?.({ jobId: 'j', state: 'queued', queuePosition: 2 });
    opts.onState?.({ jobId: 'j', state: 'queued' });
    opts.onState?.({ jobId: 'j', state: 'running' });
    return [
      { stem: 'vocals', assetId: 'aud_v', name: 'Vocals', role: 'vocal', sampleRate: 8000, channels: 1, duration: 9 },
      { stem: 'drums', assetId: 'aud_d', name: 'Drums', role: 'drums', sampleRate: 8000, channels: 1, duration: 9 },
    ];
  };
  h.downloadAudio = async () => new ArrayBuffer(8);
  h.putAudio = async () => {};
});
afterEach(() => { vi.useRealTimers(); });

const said = (re: RegExp) => toasts.some((t) => re.test(String(t[1])));

describe('Break down a song', () => {
  it('brings the song in, takes its tempo and splits it into stem tracks', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={song()} />);
    await waitFor(() => expect(said(/^Split into vocals, drums/)).toBe(true), { timeout: 5000 });
    const p = current();
    const names = p.tracks.map((t: Props) => t.name);
    expect(names).toEqual(expect.arrayContaining(['Naz (original)', 'Vocals', 'Drums']));
    expect(p.audioAssets.aud_v.stemOf).toBeTruthy();
    expect(h.audio.has('aud_v')).toBe(true);
  });

  it('says why when the stems do not download', async () => {
    h.downloadAudio = async () => null;
    h.putAudio = async () => { throw new Error('private mode'); };
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={song()} />);
    await waitFor(() => expect(said(/didn't download/)).toBe(true), { timeout: 5000 });
    expect(said(/Could not store audio on this device/)).toBe(true);
  });

  it('passes on a server that cannot split as information, and other failures as errors', async () => {
    const { StemSplitError } = await import('@/lib/daw/stem-split');
    h.runStemSplit = async () => { throw new StemSplitError('Stem splitting isn\'t set up on this server yet.', 'no_separator'); };
    const r = render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={song()} />);
    await waitFor(() => expect(toasts.some((t) => t[0] === 'info' && /isn't set up/.test(String(t[1])))).toBe(true), { timeout: 5000 });
    r.unmount();
    h.runStemSplit = async () => { throw new Error('boom'); };
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={song('Other.mp3')} />);
    await waitFor(() => expect(said(/The split didn't work this time/)).toBe(true), { timeout: 5000 });
  });

  it('does nothing more when the file is not music', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={new File(['x'], 'notes.txt', { type: 'text/plain' })} />);
    await waitFor(() => expect(said(/Skipped \(not music\): notes.txt/)).toBe(true));
  });

  it('splits from the inspector, and refuses stock sounds and unknown files', async () => {
    const base = buildTemplate('empty');
    const t = createTrack('audio', base.tracks.length, { name: 'Song' });
    const r = ops.addAudioClip({ ...base, id: 'proj_1', tracks: [...base.tracks, t] }, t.id, 0, 16, 'aud_song', 'Song.wav');
    const p0 = { ...r.project, audioAssets: { aud_song: { id: 'aud_song', name: 'Song.wav', duration: 9, sampleRate: 8000, channels: 1, uploaded: true }, aud_stock: { id: 'aud_stock', name: 'Kick', stockId: 'kick-1', duration: 1, sampleRate: 8000, channels: 1 } } };
    render(<StudioEditor initial={p0 as never} initialRev={1} onBack={() => {}} />);
    act(() => P('ArrangeView').onSelectClip(r.clip!.id));
    expect(typeof P('Inspector').onSplitStems).toBe('function');
    act(() => P('Inspector').onSplitStems());
    await waitFor(() => expect(said(/^Split into/)).toBe(true), { timeout: 5000 });
  });
});

describe('Keep a breakdown', () => {
  it('keeps the song, stems and session as DTUs, then a new session version, and says when it fails', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} breakdown={song()} />);
    await waitFor(() => expect(said(/^Split into vocals, drums/)).toBe(true), { timeout: 5000 });
    const original = current().tracks.find((t: Props) => /\(original\)/.test(t.name));
    const songClip = original.clips[0];
    act(() => P('ArrangeView').onSelectClip(songClip.id));
    expect(P('Inspector').kept).toBe(false);
    h.keepBreakdown = async (...a: unknown[]) => {
      const p = a[0] as Props;
      (a[1] as { onStep: (s: string) => void }).onStep('Keeping the session');
      const ids = Object.keys(p.audioAssets);
      return { assetDtus: Object.fromEntries(ids.map((id, i) => [id, `dtu_${i}`])), sessionDtuId: 'dtu_s1', created: ids.length + 1, reused: 0 };
    };
    await act(async () => { P('Inspector').onKeep(); });
    await waitFor(() => expect(said(/^Kept privately as DTUs: the song, 2 stems/)).toBe(true), { timeout: 5000 });
    expect(current().sessionDTUIds).toContain('dtu_s1');
    expect(P('Inspector').kept).toBe(true);

    h.keepBreakdown = async (...a: unknown[]) => {
      const p = a[0] as Props;
      return { assetDtus: Object.fromEntries(Object.keys(p.audioAssets).map((id) => [id, p.audioAssets[id].dtuId])), sessionDtuId: 'dtu_s2', created: 1, reused: 3 };
    };
    await act(async () => { P('Inspector').onKeep(); });
    await waitFor(() => expect(said(/^Kept a new version of this session/)).toBe(true));

    const { KeepError } = await import('@/lib/daw/keep-breakdown');
    h.keepBreakdown = async () => { throw new KeepError('Save the project first, then keep it.'); };
    await act(async () => { P('Inspector').onKeep(); });
    await waitFor(() => expect(said(/^Not kept. Save the project first/)).toBe(true));
    h.keepBreakdown = async () => { throw new Error('network'); };
    await act(async () => { P('Inspector').onKeep(); });
    await waitFor(() => expect(said(/^Not kept. Saving the DTUs didn't work/)).toBe(true));
  });
});

describe('Rooms and panels', () => {
  it('starts in the room in the address and switches rooms by key', () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    expect(screen.getByTestId('studio-workspace')).toBeTruthy();
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByTestId('booth-mix')).toBeTruthy();
    expect(localStorage.getItem('concord-studio-room')).toBe('mix');
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByTestId('booth-write')).toBeTruthy();
    act(() => P('TransportBar').onRoom('produce'));
    expect(screen.getByTestId('studio-workspace')).toBeTruthy();
    expect(window.location.search).toMatch(/project=proj_1/);
  });

  it('runs the produce room: tracks, clips, views, tabs, swing and dialogs', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    const arrange = () => P('ArrangeView');
    // An instrument arrives with an open clip to write in, so no lane has to be found and double-clicked.
    act(() => arrange().onAddTrack('instrument'));
    const keys = current().tracks.at(-1);
    expect(current().tracks.at(-1).clips.length).toBe(1);
    const clipId = current().tracks.at(-1).clips[0].id;
    expect(P('MidiClipPane').clip.id).toBe(clipId);
    act(() => P('MidiClipPane').onEdit((p: Props) => p));
    act(() => P('MidiClipPane').onAudition(60, 100));
    P('MidiClipPane').getBeat();
    act(() => arrange().onResizeClip(clipId, 8));
    act(() => arrange().onPatchClip(clipId, { name: 'Riff' }));
    act(() => arrange().onSetLoop(0, 4));
    act(() => arrange().onTempo([]));
    act(() => arrange().onZoom(40));
    act(() => arrange().onSeek(4));
    act(() => arrange().onTrackChange(keys.id, { name: 'Pads' }));
    act(() => arrange().onMoveClip(clipId, keys.id, 4));
    act(() => arrange().onFlattenComp(keys.id));
    expect(current().tracks.at(-1).clips[0].name).toBe('Riff');

    act(() => P('Inspector').onClip({ gain: -2 }));
    act(() => P('Inspector').onTrack({ name: 'Keys 2' }));
    act(() => P('Inspector').onTransport({ swing: 10 }));
    act(() => P('Inspector').onProject(current()));
    act(() => P('Inspector').onDuplicateTrack());
    act(() => P('Inspector').onDeleteTrack());

    fireEvent.click(screen.getByTestId('studio-tab-devices'));
    act(() => P('DevicePanel').onTrack({ volume: -3 }));
    act(() => P('DevicePanel').onEffects([]));
    act(() => P('DevicePanel').onPreset({ id: 'pr1', name: 'Pr', type: 'synth' }));
    act(() => P('DevicePanel').onAudition(60));
    act(() => P('ChainShelf').onEffects([]));
    fireEvent.click(screen.getByTestId('studio-tab-editor'));

    fireEvent.click(screen.getByTestId('studio-view-session'));
    const sg = P('SessionGrid');
    act(() => sg.onAddTrack('drums'));
    const drums = current().tracks.at(-1);
    act(() => P('SessionGrid').onCreateClip(drums.id, 0));
    act(() => P('SessionGrid').onLaunchClip(drums.id, 'c'));
    act(() => P('SessionGrid').onStopTrack(drums.id));
    act(() => P('SessionGrid').onLaunchScene(0));
    act(() => P('SessionGrid').onSelectClip(null));
    act(() => P('SessionGrid').onSelectTrack(drums.id));
    fireEvent.click(screen.getByTestId('studio-view-arrange'));

    fireEvent.change(screen.getByLabelText('Swing'), { target: { value: '30' } });
    expect(current().transport.swing).toBe(30);
    act(() => P('GroovePicker').onSwing(12));

    act(() => P('BrowserPanel').onAddInstrument('drums-808'));
    act(() => P('BrowserPanel').onAddInstrument('piano'));
    await act(async () => { await P('BrowserPanel').onPlaceItem({ title: 'No file', kind: 'audio' }); });
    expect(said(/has no audio file attached/)).toBe(true);
    await act(async () => { P('BrowserPanel').onImportFiles([new File(['{}'], 'x.json', { type: 'application/json' })]); });

    for (const [open, name] of [['onExport', 'ExportDialog'], ['onPublish', 'PublishDialog'], ['onAutoMix', 'AutoMixDialog'], ['onVersions', 'VersionsDialog']] as const) {
      act(() => P('TransportBar')[open]());
      expect(screen.getByTestId(`stub-${name}`)).toBeTruthy();
      P(name).getAudio?.();
      act(() => P(name).onClose());
    }
    act(() => P('TransportBar').onAutoMix());
    act(() => P('AutoMixDialog').onApply(current()));
    act(() => P('TransportBar').onVersions());
    act(() => P('VersionsDialog').onRestored(current(), 3));
    fireEvent.click(screen.getByTestId('studio-ask-producer'));
    act(() => P('AskProducerDialog').onAddTracks([], {}));
    act(() => P('AskProducerDialog').onClose());
  });

  it('on a phone shows the song or the open clip, with a way back', () => {
    const wide = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...wide(q), matches: true })) as typeof window.matchMedia;
    try {
      render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
      expect(screen.queryByTestId('studio-phone-editor')).toBeNull();
      act(() => P('BrowserPanel').onAddInstrument('drums:808'));
      // Adding a kit opens its pads, and nothing else competes for the screen.
      expect(screen.getByTestId('studio-phone-editor')).toBeTruthy();
      expect(screen.queryByTestId('stub-ArrangeView')).toBeNull();
      expect(P('MidiClipPane').clip.patternId).toBeTruthy();
      act(() => P('MidiClipPane').onInstrument('drums:kit-tight'));
      expect(P('MidiClipPane').track.instrumentId).toBe('drums:kit-tight');
      act(() => P('MidiClipPane').history.undo());
      fireEvent.click(screen.getByTestId('studio-tab-devices'));
      expect(screen.getByTestId('stub-DevicePanel')).toBeTruthy();
      fireEvent.click(screen.getByTestId('studio-back-to-song'));
      const id = current().tracks.at(-1).clips[0].id;
      act(() => P('ArrangeView').onDuplicateClip(id));
      expect(current().tracks.at(-1).clips).toHaveLength(2);
      act(() => P('ArrangeView').onDeleteClip(id));
      expect(current().tracks.at(-1).clips).toHaveLength(1);
      act(() => P('ArrangeView').onOpen('editor'));
      expect(screen.getByTestId('studio-phone-editor')).toBeTruthy();
    } finally { window.matchMedia = wide; }
  });

  it('runs the transport bar controls', async () => {
    const onBack = vi.fn();
    const undo = vi.spyOn(h, 'undo');
    render(<StudioEditor initial={project()} initialRev={1} onBack={onBack} />);
    const tb = () => P('TransportBar');
    act(() => tb().onBpm(96));
    expect(current().bpm).toBe(96);
    act(() => tb().onTimeSignature(7, 8));
    expect(current().timeSignature).toEqual([7, 8]);
    act(() => tb().onTimeSignature(99, 3));
    expect(current().timeSignature).toEqual([16, 4]);
    act(() => tb().onKeyScale('D', 'minor', 0));
    act(() => tb().onRename('New title'));
    expect(current().title).toBe('New title');
    tb().onDetectKey();
    act(() => tb().onToggleLoop());
    expect(current().transport.loopEnabled).toBe(true);
    act(() => tb().onToggleMetronome());
    act(() => tb().onUndo());
    expect(undo).toHaveBeenCalled();
    act(() => tb().onRedo());
    act(() => tb().onSaveNow());
    act(() => tb().onPlay());
    act(() => tb().onStop());
    h.engine.isPlaying = true;
    act(() => tb().onStop());
    await act(async () => { tb().onBack(); });
    expect(onBack).toHaveBeenCalled();
  });

  it('runs the mix room and the master bus', () => {
    window.history.replaceState(null, '', '/lenses/studio?room=mix');
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    const mx = () => P('MixerPanel');
    act(() => mx().onMasterVolume(-2));
    act(() => mx().onToggleMastering());
    act(() => mx().onAutomation('write'));
    for (const kind of ['reverb', 'delay', 'vca', 'group']) act(() => mx().onAddReturn(kind, current().tracks[0]?.id));
    act(() => mx().onSelectTrack(current().tracks.at(-1).id));
    act(() => mx().onTrack(current().tracks.at(-1).id, { volume: -1 }));
    act(() => P('MidiLearn').onTrack(current().tracks.at(-1).id, { pan: 0.2 }));
    act(() => P('MidiLearn').onMasterVolume(-1));
    P('ScoreWorld').getAudio();
    fireEvent.click(screen.getByTestId('booth-edit-mastering'));
    expect(screen.getByTestId('stub-MasterPanel')).toBeTruthy();
    act(() => P('MasterPanel').onMastering({ ...current().masteringChain, enabled: true }));
    act(() => P('MasterPanel').onInserts([]));
    expect(current().masteringChain.enabled).toBe(true);
  });

  it('runs the write room: lyrics, sections, count-in, take import and producer', async () => {
    window.history.replaceState(null, '', '/lenses/studio?room=write');
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    act(() => P('LyricsPad').onChange('first line'));
    expect(current().lyrics).toBe('first line');
    act(() => P('SongSections').onSections([]));
    act(() => P('SongSections').onLoop(0, 0));
    expect(current().transport.loopEnd).toBe(1);
    act(() => P('TuneVocal').onProject(current()));
    P('TuneVocal').getAudio();
    fireEvent.change(screen.getByTestId('booth-count-in'), { target: { value: '1' } });
    const input = screen.getByLabelText('Import a recorded take');
    await act(async () => { fireEvent.change(input, { target: { files: [song('Take.wav')] } }); });
    await waitFor(() => expect(current().tracks.some((t: Props) => t.clips.length)).toBe(true));
    fireEvent.click(screen.getByTestId('booth-ask-producer'));
    expect(screen.getByTestId('stub-AskProducerDialog')).toBeTruthy();
  });
});

describe('Recording', () => {
  it('records a take onto a new vocal track and saves it', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { P('TransportBar').onRecord(); });
    await waitFor(() => expect(P('TransportBar').recording).toBe(true));
    await act(async () => { P('TransportBar').onRecord(); });
    await waitFor(() => expect(said(/saved$/)).toBe(true));
    const vocal = current().tracks.find((t: Props) => t.name === 'Vocal');
    expect(vocal.clips.length).toBe(1);
  });

  it('says so when the microphone does not open', async () => {
    h.rec.openInput = async () => false;
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { P('TransportBar').onRecord(); });
    expect(said(/Microphone not available/)).toBe(true);
    h.rec.openInput = async () => { h.rec.state.open = true; return true; };
  });

  it('keeps the take when the input disconnects mid-recording', async () => {
    const { rerender } = render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { P('TransportBar').onRecord(); });
    await waitFor(() => expect(P('TransportBar').recording).toBe(true));
    h.rec.state = { ...h.rec.state, open: false, error: 'Device lost' };
    rerender(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { P('TransportBar').onSaveNow(); });
    await waitFor(() => expect(said(/input disconnected/)).toBe(true));
  });

  it('warns when nothing was captured', async () => {
    const stop = h.rec.stop;
    h.rec.stop = () => null;
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { P('TransportBar').onRecord(); });
    await waitFor(() => expect(P('TransportBar').recording).toBe(true));
    await act(async () => { P('TransportBar').onStop(); });
    expect(said(/Nothing was captured/)).toBe(true);
    h.rec.stop = stop;
  });
});

describe('Keyboard', () => {
  it('plays, saves, undoes, loops, clicks and edits the selected clip', () => {
    const undo = vi.spyOn(h, 'undo');
    const redo = vi.spyOn(h, 'redo');
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    act(() => P('ArrangeView').onAddTrack('instrument'));
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    // Undo still answers with the focus on a dropdown, and leaves a text box its own undo.
    const list = document.body.appendChild(document.createElement('select')), box = document.body.appendChild(document.createElement('input'));
    expect(fireEvent.keyDown(list, { key: 'z', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(list, { key: 'z', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(box, { key: 'z', ctrlKey: true })).toBe(true);
    list.remove(); box.remove();
    h.undo.mockClear(); h.redo.mockClear();
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(undo).toHaveBeenCalled();
    expect(redo).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(current().tracks.at(-1).clips.length).toBe(2);
    fireEvent.keyDown(window, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'l' });
    fireEvent.keyDown(window, { key: 'k' });
    fireEvent.keyDown(window, { key: 'Escape' });
    act(() => P('ArrangeView').onSelectClip(current().tracks.at(-1).clips[0].id));
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(current().tracks.at(-1).clips.length).toBe(1);
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'l' });
    input.remove();
  });

  it('guards a pending save on unload', () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('Drops, imports and stock sounds', () => {
  it('plans the song from the Write room, and a saved change refreshes the sections', () => {
    window.history.replaceState(null, '', '/lenses/studio?room=write');
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    expect(P('ArrangementSketch')).toBeUndefined();
    act(() => P('SongSections').onPlan());
    expect(screen.getByTestId('studio-arrangement-sketch')).toBeTruthy();
    expect(P('ArrangementSketch')).toMatchObject({ projectId: 'proj_1', hostPicksProject: true, pins: false });
    const before = P('SongSections').rev;
    act(() => P('ArrangementSketch').onChanged());
    expect(P('SongSections').rev).toBe(before + 1);
    act(() => P('SongSections').onPlan());
    expect(screen.queryByTestId('studio-arrangement-sketch')).toBeNull();
  });

  it('puts library effects, parts and whole styles in the song', async () => {
    window.history.replaceState(null, '', '/lenses/studio?room=produce');
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    act(() => P('BrowserPanel').onAddPart('trap:bass'));
    expect(current().tracks.at(-1).clips[0].midiNotes.length).toBeGreaterThan(3);
    expect(current().bpm).toBe(142); // an empty song takes the part's tempo
    const n = current().tracks.length;
    act(() => P('BrowserPanel').onAddSet('house'));
    expect(current().tracks.length).toBe(n + 5);
    expect(current().bpm).toBe(142); // and then keeps its own
    await act(async () => { P('ArrangeView').onDropItem(null, 4, JSON.stringify({ type: 'part', partId: 'rock:drums' })); });
    expect(current().tracks.at(-1).instrumentId).toBe('drums:kit-rock');
  });

  it('handles browser drops of instruments, library items and stock sounds', async () => {
    const ok = { ok: true, status: 200, blob: async () => new Blob([new Uint8Array(8)], { type: 'application/octet-stream' }) } as unknown as Response;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok);
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    act(() => P('ArrangeView').onAddTrack('instrument'));
    const keys = current().tracks.at(-1);
    const drop = (payload: string, tid: string | null = keys.id) => act(async () => { P('ArrangeView').onDropItem(tid, 0, payload); });
    await drop('not json');
    await drop(JSON.stringify({ type: 'instrument', instrumentId: 'piano' }));
    await drop(JSON.stringify({ type: 'instrument', instrumentId: 'drums-808' }));
    await drop(JSON.stringify({ type: 'library', item: { title: 'Loop', kind: 'audio', url: '/x.wav' } }), null);
    await waitFor(() => expect(Object.keys(current().audioAssets || {}).length).toBe(1));
    fetchSpy.mockResolvedValueOnce({ ok: false, status: 404 } as unknown as Response);
    await drop(JSON.stringify({ type: 'library', item: { title: 'Gone', kind: 'midi', url: '/gone.mid' } }), null);
    expect(said(/Couldn't load "Gone"/)).toBe(true);
    await drop(JSON.stringify({ type: 'stock', stockId: 'no-such-sound' }), null);
    const { STOCK_SOUNDS } = await import('@/lib/daw/stock-sounds') as unknown as { STOCK_SOUNDS?: Array<{ id: string }> };
    const stockId = STOCK_SOUNDS?.[0]?.id;
    if (stockId) {
      await drop(JSON.stringify({ type: 'stock', stockId }), null);
      await drop(JSON.stringify({ type: 'stock', stockId }), null);
      await act(async () => { P('BrowserPanel').onPreview({ kind: 'stock', id: stockId }); });
      expect(P('BrowserPanel').preview).toEqual({ key: `stock:${stockId}`, loading: false });
      act(() => h.src.onended?.());
      expect(P('BrowserPanel').preview).toBeNull();
      await act(async () => { P('BrowserPanel').onPreview(null); });
      await act(async () => { await P('BrowserPanel').onPlaceStock(stockId, null, 0); });
    }
    fetchSpy.mockRestore();
  });

  it('imports MIDI, presets and audio dropped on the arrangement, and loads a sampler', async () => {
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    const preset = new File([JSON.stringify({ id: 'pr_x', name: 'Glass', type: 'synth' })], 'glass.preset.json', { type: 'application/json' });
    const bad = new File(['{'], 'broken.preset.json', { type: 'application/json' });
    await act(async () => { P('ArrangeView').onDropFiles(null, 0, [preset, bad]); });
    const midi = new File([new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 0, 0, 96])], 'empty.mid', { type: 'audio/midi' });
    await act(async () => { P('ArrangeView').onDropFiles(null, 0, [midi]); });
    await act(async () => { P('ArrangeView').onDropFiles(null, 0, [song('a.wav'), song('b.wav')]); });
    await waitFor(() => expect(current().tracks.filter((t: Props) => t.clips.length).length).toBe(2));

    const decode = h.engine.ctx.decodeAudioData;
    h.engine.ctx.decodeAudioData = async () => { throw new Error('bad'); };
    await act(async () => { P('ArrangeView').onDropFiles(null, 0, [song('c.flac')]); });
    expect(said(/can't decode that audio format/)).toBe(true);
    h.engine.ctx.decodeAudioData = decode;

    act(() => P('ArrangeView').onAddTrack('instrument'));
    const sampler = current().tracks.at(-1);
    const assetId = Object.keys(current().audioAssets)[0];
    act(() => P('ArrangeView').onSelectTrack(sampler.id));
    fireEvent.click(screen.getByTestId('studio-tab-devices'));
    act(() => P('DevicePanel').onLoadSample(assetId));
    act(() => P('DevicePanel').onForkPreset());
    await act(async () => { P('DevicePanel').onDropItem(JSON.stringify({ type: 'instrument', instrumentId: 'piano' })); });
    await act(async () => { P('DevicePanel').onImportFile(song('d.wav')); });

    act(() => P('SessionGrid')?.onDropFiles);
    fireEvent.click(screen.getByTestId('studio-view-session'));
    await act(async () => { P('SessionGrid').onDropFiles(sampler.id, 1, [song('e.wav')]); });
  });

  it('moves an audio clip onto the wrong kind of track with a note', () => {
    const base = buildTemplate('empty');
    const t = createTrack('audio', base.tracks.length, { name: 'Song' });
    const k = createTrack('instrument', base.tracks.length + 1, { name: 'Keys' });
    const r = ops.addAudioClip({ ...base, id: 'proj_1', tracks: [...base.tracks, t, k] }, t.id, 0, 16, 'aud_song', 'Song.wav');
    render(<StudioEditor initial={r.project as never} initialRev={1} onBack={() => {}} />);
    act(() => P('ArrangeView').onMoveClip(r.clip!.id, k.id, 2));
    act(() => P('ArrangeView').onMoveClip('missing', k.id, 2));
    act(() => P('ArrangeView').onSelectClip(r.clip!.id));
    expect(screen.getByTestId('stub-AudioClipPane')).toBeTruthy();
    act(() => P('AudioClipPane').onEdits(null));
    act(() => P('AudioClipPane').onClip({ gain: 1 }));
    act(() => P('AudioClipPane').onProject(current()));
  });

  it('saves a brand-new project right away', async () => {
    const save = vi.spyOn(h, 'saveNow');
    render(<StudioEditor initial={project({ id: 'local_1' })} initialRev={0} onBack={() => {}} />);
    await waitFor(() => expect(save).toHaveBeenCalled());
  });
});

describe('sounds an agent sent to this song', () => {
  const waiting = [
    { id: 'a1', sound: 'rec:grand-piano', kind: 'instrument', name: 'Grand Piano', bar: 3, notes: [{ pitch: 60, start: 0, length: 2, velocity: 90 }, { pitch: 67, start: 4, length: 2, velocity: 80 }] },
    { id: 'a2', sound: 'house:bass', kind: 'part', name: 'House bass', bar: 1, bars: 8 },
    { id: 'a3', sound: 'drums:kit-rock', kind: 'kit', name: 'Big Room Kit', bar: 1 },
    { id: 'a4', sound: 'groove:gone', kind: 'groove', name: 'Gone', bar: 1 },
  ];
  afterEach(() => { h.soundQueue = async () => []; h.saved = async () => true; });

  it('puts them in, saves, and only then says they are placed', async () => {
    const calls: unknown[][] = [];
    h.soundQueue = async (...a) => { calls.push(a); return waiting; };
    let server = false;
    h.saved = async () => server;
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { await h.collect(); });
    const added = current().tracks.filter((t: Props) => t.clips.length);
    expect(added.map((t: Props) => t.instrumentId)).toEqual(expect.arrayContaining(['rec:grand-piano', 'drums:kit-rock']));
    expect(added).toHaveLength(3);
    const piano = added.find((t: Props) => t.instrumentId === 'rec:grand-piano').clips[0];
    expect([piano.startBeat, piano.lengthBeats, piano.midiNotes.map((n: Props) => n.pitch)]).toEqual([8, 8, [60, 67]]);
    expect(added.some((t: Props) => t.clips[0].lengthBeats === 32)).toBe(true);
    expect(said(/3 sounds were added/)).toBe(true);
    expect(calls).toEqual([['proj_1']]); // not saved yet, so nothing is let go of

    server = true;
    await act(async () => { await h.collect(); });
    expect(current().tracks.filter((t: Props) => t.clips.length)).toHaveLength(3);
    expect(calls.at(-1)).toEqual(['proj_1', ['a1', 'a2', 'a3']]);
  });

  it('does not place one twice when the song is opened again', async () => {
    const calls: unknown[][] = [];
    h.soundQueue = async (...a) => { calls.push(a); return waiting.slice(0, 1); };
    render(<StudioEditor initial={project({ placed: ['a1'] })} initialRev={1} onBack={() => {}} />);
    await act(async () => { await h.collect(); });
    expect(current().tracks.some((t: Props) => t.clips.length)).toBe(false);
    expect(calls.at(-1)).toEqual(['proj_1', ['a1']]);
  });

  it('keeps them waiting when the server cannot be reached', async () => {
    h.soundQueue = async () => { throw new Error('offline'); };
    render(<StudioEditor initial={project()} initialRev={1} onBack={() => {}} />);
    await act(async () => { await h.collect(); });
    expect(toasts).toEqual([]);
  });
});

describe('A finished vocal coming back from the vocal desk', () => {
  const pcm = { channels: [new Float32Array(80)], sampleRate: 8000 };
  const withVocal = () => {
    const p = project() as unknown as Props;
    const t = createTrack('audio', 0, { name: 'Lead vocal' });
    t.clips = [{ id: 'c1', trackId: t.id, type: 'audio', name: 'take', startBeat: 0, lengthBeats: 4, audioBufferId: 'aud_raw' } as never];
    return { ...p, tracks: [t], audioAssets: { aud_raw: { id: 'aud_raw', name: 'take' } } } as Props;
  };
  const finished = (from: Props) => {
    const next = { ...from, audioAssets: { ...from.audioAssets, aud_clean: { id: 'aud_clean', name: 'take, cleaned', madeFrom: 'aud_raw' } }, tracks: from.tracks.map((t: Props) => ({ ...t, clips: t.clips.map((c: Props) => ({ ...c, audioBufferId: 'aud_clean' })) })) };
    return { made: [{ id: 'aud_clean', name: 'take, cleaned', pcm }], next };
  };
  const openDesk = () => {
    window.history.replaceState(null, '', '/lenses/studio?room=write');
    render(<StudioEditor initial={withVocal() as never} initialRev={1} onBack={() => {}} />);
    return P('FinishVocal').project as Props;
  };

  it('puts the new recording on the track, keeps it on the device, and keeps the first one', async () => {
    const kept: string[] = [];
    h.putAudio = async (r: unknown) => { kept.push((r as { id: string }).id); };
    const from = openDesk();
    const { made, next } = finished(from);
    let ok: boolean | undefined;
    await act(async () => { ok = await P('FinishVocal').onMade(made, next, from); });
    expect(ok).toBe(true);
    const p = P('FinishVocal').project as Props;
    expect(p.tracks[0].clips[0].audioBufferId).toBe('aud_clean');
    expect(Object.keys(p.audioAssets)).toEqual(['aud_raw', 'aud_clean']);
    expect(h.audio.has('aud_clean')).toBe(true);
    expect(kept).toEqual(['aud_clean']);
  });

  it('leaves the track alone when it was edited in the meantime, or the song was swapped', async () => {
    const from = openDesk();
    const { made, next } = finished(from);
    const stale = { ...from, tracks: from.tracks.map((t: Props) => ({ ...t, clips: [] })) };
    let ok: boolean | undefined;
    await act(async () => { ok = await P('FinishVocal').onMade(made, next, stale); });
    expect(ok).toBe(false);
    expect(said(/changed while the vocal tools were working/)).toBe(true);
    await act(async () => { ok = await P('FinishVocal').onMade(made, next, { ...from, id: 'other' }); });
    expect(ok).toBe(false);
    expect((P('FinishVocal').project as Props).tracks[0].clips[0].audioBufferId).toBe('aud_raw');
  });

  it('says so when the device has no room to keep it', async () => {
    h.putAudio = async () => { throw new Error('full'); };
    const from = openDesk();
    const { made, next } = finished(from);
    await act(async () => { await P('FinishVocal').onMade(made, next, from); });
    expect(said(/Could not store the new recording/)).toBe(true);
  });
});
