/** The studio's working surfaces: the arrangement, the waveform, the mixer's meters and routing, the transport, playing together. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const audio = new Map<string, { channels: Float32Array[]; sampleRate: number }>();
  const engine = {
    beat: 0, isPlaying: false, transportState: 'stopped', launchedClips: {}, soundStatus: { loading: [] as string[], failed: [] as string[] }, level: -12,
    getBeat: () => engine.beat, trackPeakDb: () => engine.level, masterPeakDb: () => engine.level,
    trackMeter: () => ({ peak: engine.level, rms: -18, correlation: 0.5 }), masterLoudness: () => ({ integratedLufs: -14.2, truePeakDbtp: -1.1 }),
    audioMap: () => audio, retrySounds: vi.fn(), subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
  };
  return { engine, audio, emit: () => listeners.forEach((f) => f()), run: vi.fn(), answers: {} as Record<string, unknown>, poll: null as null | (() => Promise<void>), pollOn: false };
});
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => h.engine }));
vi.mock('@/lib/api/client', () => ({ lensRun: async (...a: unknown[]) => { h.run(...a); const r = h.answers[a[1] as string]; if (r instanceof Error) throw r; return { data: r ?? { ok: true, result: {} } }; } }));
vi.mock('@/hooks/useSmartPolling', () => ({ useSmartPolling: (f: () => Promise<void>, _ms: number, o: { enabled: boolean }) => { h.poll = f; h.pollOn = o.enabled; } }));
vi.mock('@/components/studio/daw/PitchEditor', () => ({ PitchEditor: () => <div data-testid="pitch" /> }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('next/dynamic', () => ({ default: (_load: unknown, o: { loading: () => React.ReactNode }) => { const D = () => <>{o.loading()}</>; return D; } }));

import { ArrangeView, type ArrangeViewProps } from '@/components/studio/daw/ArrangeView';
import { AudioClipPane } from '@/components/studio/daw/AudioClipPane';
import { MixerPanel, type MixerPanelProps } from '@/components/studio/daw/MixerPanel';
import { TransportBar, type TransportBarProps } from '@/components/studio/daw/TransportBar';
import { CollabPanel } from '@/components/studio/CollabPanel';
import { StudioDawWorkspace } from '@/components/studio/StudioDawWorkspace';
import { SongSections } from '@/components/studio/booth/SongSections';
import { formatPosition, formatTime } from '@/components/studio/daw/engine-hooks';
import { assetMeta, createAudioClip, createBus, createMidiClip, createProject, createTrack, note } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';

let frames: FrameRequestCallback[] = [];
const frame = () => act(() => { const f = frames; frames = []; f.forEach((x) => x(0)); });
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.assign(h.engine, { beat: 0, isPlaying: false, soundStatus: { loading: [], failed: [] }, level: -12 });
  h.audio.clear(); h.run.mockClear(); h.answers = {};
});
afterEach(() => vi.unstubAllGlobals());

function song(): DAWProject {
  const vox = createTrack('audio', 0, { name: 'Vocal' });
  const keys = createTrack('instrument', 1, { name: 'Keys' });
  const p = createProject('Song', 120);
  return {
    ...p,
    tracks: [{ ...vox, clips: [{ ...createAudioClip(vox, 4, 8, 'take', 'Take 1'), offset: 1 }] }, { ...keys, clips: [createMidiClip(keys, 0, 4, [note(60, 0, 1), note(67, 2, 1)])] }],
    audioAssets: { take: { ...assetMeta('take', 'Take 1', [new Float32Array(80)], 10) } },
  };
}

function arrange(project = song()) {
  const names = ['onSelectTrack', 'onSelectClip', 'onAddTrack', 'onCreateClip', 'onMoveClip', 'onResizeClip', 'onPatchClip', 'onSeek', 'onSetLoop', 'onTrackChange', 'onDropFiles', 'onDropItem', 'onZoom', 'onTempo', 'onAuditionTake', 'onSwipeTake', 'onRenameTake', 'onDeleteTake', 'onStarTake', 'onCycleTake', 'onFlattenComp'] as const;
  const on = Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
  const props = { project, beatWidth: 20, selectedTrackId: null, selectedClipId: null, recordingTrackIds: [], audition: null, ...on } as unknown as ArrangeViewProps;
  const view = render(<ArrangeView {...props} />);
  return { on, project, view, vox: project.tracks[0], keys: project.tracks[1] };
}
const HEAD = 208; // the track headers, left of beat 0

describe('the arrangement', () => {
  const drag = (el: Element, toX: number, opts = {}) => {
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 10, ...opts });
    fireEvent.pointerMove(window, { clientX: 400 + toX, clientY: 10, ...opts });
    fireEvent.pointerUp(window);
  };

  it('moves, trims and slips a clip, and leaves it alone on a plain click', () => {
    const { on, vox } = arrange();
    const clip = screen.getAllByTestId('studio-clip')[0];
    const id = vox.clips[0].id;
    drag(clip, 40);
    expect(on.onMoveClip).toHaveBeenLastCalledWith(id, vox.id, 6);
    drag(within(clip).getByTitle('Trim end'), -40);
    expect(on.onResizeClip).toHaveBeenLastCalledWith(id, 6);
    drag(within(clip).getByTitle('Trim start'), 40);
    // Two beats at 120 BPM is one second further into the recording.
    expect(on.onPatchClip).toHaveBeenLastCalledWith(id, { startBeat: 6, lengthBeats: 6, offset: 2 });
    drag(clip, 20, { altKey: true });
    expect(on.onPatchClip).toHaveBeenLastCalledWith(id, { offset: 1.5 });
    const patches = on.onPatchClip.mock.calls.length;
    drag(within(clip).getByTitle('Trim start'), 0);
    drag(clip, 0);
    expect([on.onPatchClip.mock.calls.length, on.onMoveClip.mock.calls.length]).toEqual([patches, 1]);
  });

  it('seeks from the ruler, and sets a loop with Shift', () => {
    const { on } = arrange();
    const ruler = screen.getByText('2').parentElement!;
    fireEvent.pointerDown(ruler, { clientX: HEAD + 100 });
    expect(on.onSeek).toHaveBeenCalledWith(5);
    fireEvent.pointerDown(ruler, { clientX: HEAD + 240, shiftKey: true });
    fireEvent.pointerMove(window, { clientX: HEAD + 100 });
    fireEvent.pointerUp(window, { clientX: HEAD + 80 });
    expect(on.onSetLoop).toHaveBeenCalledWith(4, 12);
  });

  it('takes files and sounds dropped on a lane or below the tracks', () => {
    const { on, vox } = arrange();
    const file = new File(['x'], 'beat.mp3');
    // jsdom's drop event has no mouse position of its own.
    const drop = (el: Element, x: number, files: File[], text = '') => {
      const e = createEvent.drop(el, { dataTransfer: { files, getData: () => text } });
      Object.defineProperty(e, 'clientX', { value: x });
      fireEvent(el, e);
    };
    drop(screen.getAllByTestId('studio-lane')[0], HEAD + 82, [file]);
    expect(on.onDropFiles).toHaveBeenCalledWith(vox.id, 4, [file]);
    drop(screen.getByText('Drop audio or MIDI here to add a new track'), 0, [], 'fx:rain');
    expect(on.onDropItem).toHaveBeenCalledWith(null, 0, 'fx:rain');
  });

  it('adds clips and tracks, zooms, and changes a track from its header', () => {
    const { on, vox, keys } = arrange();
    fireEvent.doubleClick(screen.getAllByTestId('studio-lane')[1], { clientX: HEAD + 100 });
    fireEvent.doubleClick(screen.getAllByTestId('studio-lane')[0], { clientX: HEAD + 100 });
    expect(on.onCreateClip.mock.calls).toEqual([[keys.id, 4]]);
    fireEvent.click(screen.getByTestId('studio-add-track'));
    fireEvent.click(screen.getByTestId('studio-add-drums'));
    expect(on.onAddTrack).toHaveBeenCalledWith('drums');
    fireEvent.wheel(screen.getByTestId('studio-arrange'), { ctrlKey: true, deltaY: -1 });
    expect(on.onZoom).toHaveBeenCalledWith(23);
    fireEvent.click(screen.getByLabelText('Vocal mute'));
    fireEvent.click(screen.getByLabelText('Vocal solo'));
    fireEvent.click(screen.getByLabelText('Vocal arm for recording'));
    expect(on.onTrackChange.mock.calls.map((c) => c.slice(0, 2))).toEqual([[vox.id, { mute: true }], [vox.id, { solo: true }], [vox.id, { armed: true }]]);
    fireEvent.keyDown(screen.getAllByTestId('studio-track-name')[0], { key: 'F2' });
    const box = screen.getByDisplayValue('Vocal');
    fireEvent.change(box, { target: { value: 'Lead' } });
    fireEvent.blur(box);
    expect(on.onTrackChange).toHaveBeenLastCalledWith(vox.id, { name: 'Lead' }, undefined);
  });

  it('adds, moves, bends and removes tempo points', () => {
    const p = song();
    const { on, view } = arrange({ ...p, arrangement: { ...p.arrangement, tempo: [{ beat: 0, bpm: 120, curve: 'step' }, { beat: 8, bpm: 90, curve: 'step' }] } } as DAWProject);
    const lane = screen.getByTestId('studio-tempo-lane');
    const points = screen.getAllByTestId('studio-tempo-point');
    expect(points).toHaveLength(2);
    fireEvent.click(points[1]);
    fireEvent.click(within(lane).getByText('Ramp'));
    expect(on.onTempo.mock.calls.at(-1)![0][1]).toMatchObject({ beat: 8, curve: 'linear' });
    fireEvent.click(within(lane).getByText('Delete'));
    expect(on.onTempo.mock.calls.at(-1)![0]).toHaveLength(1);
    drag(points[1], 40);
    expect(on.onTempo.mock.calls.at(-1)![0][1].beat).toBe(10);
    fireEvent.change(within(lane).getByLabelText('Tempo point BPM'), { target: { value: '100' } });
    expect(on.onTempo.mock.calls.at(-1)![0].some((t: { bpm: number }) => t.bpm === 100)).toBe(true);
    fireEvent.doubleClick(view.container.querySelector('[title^="Double-click to add a tempo"]')!, { clientX: HEAD + 80 });
    expect(on.onTempo.mock.calls.at(-1)![0].some((t: { beat: number }) => t.beat === 4)).toBe(true);
  });

  it('draws a clip from its real sound as soon as it has loaded, and follows the playhead', () => {
    const { view } = arrange();
    const wave = () => view.container.querySelector('path[class*="fill-white/60"]')?.getAttribute('d');
    const before = wave();
    const loud = new Float32Array(800); loud.fill(0.9, 100, 200);
    act(() => { h.audio.set('take', { channels: [loud], sampleRate: 100 }); h.emit(); });
    expect(wave()).toBeTruthy();
    expect(wave()).not.toBe(before);
    h.engine.beat = 3;
    frame(); frame();
    expect(view.container.querySelector('.bg-emerald-300')!.getAttribute('style')).toContain('translateX(60px)');
  });
});

describe('one recording up close', () => {
  function pane(stereo = true) {
    const p = song();
    const ch = new Float32Array(48000 * 4);
    for (const s of [0.25, 1, 1.75, 2.5]) for (let i = 0; i < 2000; i++) ch[s * 48000 + i] = 0.5 * Math.exp(-i / 400);
    const on = { edits: vi.fn(), clip: vi.fn(), project: vi.fn() };
    const clip = { ...p.tracks[0].clips[0], offset: 0 };
    const project = { ...p, tracks: [{ ...p.tracks[0], clips: [clip] }] };
    render(<AudioClipPane clip={clip} project={project} pcm={{ channels: stereo ? [ch, ch] : [ch], sampleRate: 48000 }} onEdits={on.edits} onClip={on.clip} onProject={on.project} />);
    return on;
  }

  it('opens a stereo recording on its waveform and a single voice on its pitch', () => {
    pane(false);
    expect(screen.getByTestId('pitch')).toBeTruthy();
    fireEvent.click(screen.getByText('Waveform'));
    expect(screen.getByLabelText('Clip waveform')).toBeTruthy();
    fireEvent.click(screen.getByText('Pitch'));
    expect(screen.queryByLabelText('Clip waveform')).toBeNull();
  });

  it('edits just the part that is selected', () => {
    const on = pane();
    fireEvent.click(screen.getByText('Reverse selection'));
    expect(on.clip).not.toHaveBeenCalled();
    const wave = screen.getByLabelText('Clip waveform');
    wave.getBoundingClientRect = () => ({ left: 0, width: 400 }) as DOMRect;
    fireEvent.pointerDown(wave, { clientX: 200 });
    fireEvent.pointerMove(window, { clientX: 100 });
    fireEvent.pointerUp(window);
    fireEvent.click(screen.getByText('Reverse selection'));
    expect(on.clip).toHaveBeenLastCalledWith({ regionEdits: [{ start: 1, end: 2, gainDb: 0, reverse: true }] }, expect.any(String));
    fireEvent.click(screen.getByText('Normalize selection'));
    expect(on.clip.mock.calls.at(-1)![0].regionEdits[0].gainDb).toBeCloseTo(6.02, 1);
    fireEvent.click(screen.getByText('Selection +1 dB'));
    expect(on.clip.mock.calls.at(-1)![0].regionEdits[0].gainDb).toBe(1);
    fireEvent.wheel(wave, { deltaY: -1 });
    fireEvent.click(screen.getByText('Slice to grid'));
    expect(on.project.mock.calls[0][0].tracks[0].clips).toHaveLength(4);
  });
});

describe('the mixer', () => {
  function desk(track = 0) {
    const p = song();
    const verb = createBus(2, 'Reverb');
    const lane = { id: 'l', name: 'Volume', parameterPath: 'volume', visible: true, points: [{ id: 'pt', beat: 2, value: -6, curve: 'linear' as const }] };
    const project = { ...p, tracks: [{ ...p.tracks[0], sendLevels: { [verb.id]: -10 }, automationLanes: [lane] }, p.tracks[1], verb] } as DAWProject;
    const on = { onSelectTrack: vi.fn(), onTrack: vi.fn(), onMasterVolume: vi.fn(), onToggleMastering: vi.fn(), onAddReturn: vi.fn(), onAutomation: vi.fn() };
    render(<MixerPanel project={project} selectedTrackId={project.tracks[track].id} size="console" {...(on as unknown as Omit<MixerPanelProps, 'project' | 'selectedTrackId'>)} />);
    return { on, verb, vox: project.tracks[0] };
  }

  it('shows live levels and loudness', () => {
    desk();
    frame();
    expect(screen.getByTestId('studio-master-lufs').textContent).toBe('-14.2 LUFS');
    expect(screen.getByTestId('studio-master-truepeak').textContent).toBe('-1.1 dBTP');
    expect(within(screen.getAllByTestId('studio-mixer-strip')[0]).getByTitle('RMS').textContent).toBe('-18');
    h.engine.level = -120;
    expect(screen.getAllByText('-12.0').length).toBeGreaterThan(0);
  });

  it('moves faders, sends and lane points', () => {
    const { on, verb, vox } = desk();
    fireEvent.change(screen.getByLabelText('Vocal volume'), { target: { value: '-60' } });
    expect(on.onTrack).toHaveBeenLastCalledWith(vox.id, { volume: -Infinity }, expect.any(String));
    fireEvent.change(screen.getByLabelText('Master volume'), { target: { value: '-3' } });
    expect(on.onMasterVolume).toHaveBeenLastCalledWith(-3);
    fireEvent.change(screen.getByLabelText('Reverb send level'), { target: { value: '-4' } });
    expect(on.onTrack.mock.calls.at(-1)![1].sendLevels).toEqual({ [verb.id]: -4 });
    fireEvent.click(screen.getByLabelText('Reverb pre-fader'));
    expect(on.onTrack.mock.calls.at(-1)![1].sendPre).toEqual({ [verb.id]: true });
    fireEvent.click(screen.getByLabelText('Remove Reverb send'));
    expect(on.onTrack.mock.calls.at(-1)![1]).toEqual({ sendLevels: {}, sendPre: {} });
    const value = () => on.onTrack.mock.calls.at(-1)![1].automationLanes[0].points;
    fireEvent.change(screen.getByLabelText('Volume at beat 2'), { target: { value: '-9' } });
    expect(value()[0].value).toBe(-9);
    fireEvent.change(screen.getByLabelText('Curve at beat 2'), { target: { value: 'step' } });
    expect(value()[0].curve).toBe('step');
    fireEvent.click(screen.getByLabelText('Delete Volume point at 2'));
    expect(value()).toEqual([]);
    fireEvent.click(screen.getByText('Add point'));
    expect(value()).toHaveLength(2);
    for (const [label, kind] of [['Add return (Reverb)', 'reverb'], ['Add return (Delay)', 'delay'], ['Add group bus', 'group'], ['Add VCA', 'vca']]) {
      fireEvent.click(screen.getByText(label));
      expect(on.onAddReturn).toHaveBeenLastCalledWith(kind);
    }
    fireEvent.change(screen.getByLabelText('Automation mode'), { target: { value: 'latch' } });
    expect(on.onAutomation).toHaveBeenCalledWith('latch');
  });
});

describe('the transport', () => {
  function bar(over: Partial<TransportBarProps> = {}) {
    const names = ['onRoom', 'onBack', 'onPlay', 'onStop', 'onRecord', 'onToggleLoop', 'onToggleMetronome', 'onBpm', 'onTimeSignature', 'onKeyScale', 'onDetectKey', 'onRename', 'onUndo', 'onUndoTo', 'onRedo', 'onSaveNow', 'onVersions', 'onAutoMix', 'onExport', 'onPublish'] as const;
    const on = Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
    render(<TransportBar {...({ project: song(), room: 'produce', transport: 'stopped', recording: false, metronome: false, save: { status: 'idle' }, canUndo: true, canRedo: true, steps: () => [], ...on, ...over } as unknown as TransportBarProps)} />);
    return on;
  }

  it('runs every control', () => {
    const on = bar();
    for (const [name, fn] of [['Play', 'onPlay'], ['Record', 'onRecord'], ['Loop', 'onToggleLoop'], ['Metronome', 'onToggleMetronome'], ['Undo', 'onUndo'], ['Redo', 'onRedo'], ['Version history', 'onVersions'], ['Auto Mix', 'onAutoMix'], ['Export', 'onExport'], ['Publish', 'onPublish']] as const) {
      fireEvent.click(screen.getByLabelText(name));
      expect(on[fn], name).toHaveBeenCalledTimes(1);
    }
    fireEvent.click(screen.getByTestId('studio-save-status'));
    expect(on.onSaveNow).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Song title'), { target: { value: 'New name' } });
    expect(on.onRename).toHaveBeenCalledWith('New name');
    fireEvent.change(screen.getByLabelText('Beats per bar'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Beat unit'), { target: { value: '8' } });
    expect(on.onTimeSignature.mock.calls).toEqual([[3, 4], [4, 8]]);
  });

  it('takes a tempo it can play, and explains one it cannot', () => {
    const on = bar();
    const tempo = screen.getByLabelText('Tempo (BPM)') as HTMLInputElement;
    fireEvent.change(tempo, { target: { value: '96' } });
    expect(on.onBpm).toHaveBeenLastCalledWith(96);
    for (const bad of ['99999', '0', '']) {
      fireEvent.change(tempo, { target: { value: bad } });
      expect(screen.getByRole('alert').textContent).toMatch(/Tempo must be between/);
    }
    fireEvent.keyDown(tempo, { key: 'Enter' });
    expect([tempo.value, screen.queryByRole('alert')]).toEqual(['120', null]);
    fireEvent.change(tempo, { target: { value: '9999' } });
    fireEvent.blur(tempo);
    expect(tempo.value).toBe('120');
    expect(on.onBpm).toHaveBeenCalledTimes(1);
  });

  it('shows position, saving, and sounds that are loading or missing', () => {
    h.engine.soundStatus = { loading: ['Grand Piano', 'Harp'], failed: [] };
    bar({ transport: 'playing', save: { status: 'error', error: 'Disk full' } as TransportBarProps['save'] });
    expect(screen.getByText('Disk full')).toBeTruthy();
    expect(screen.getByLabelText('Stop')).toBeTruthy();
    expect(screen.getByTestId('studio-sound-status').textContent).toMatch(/Loading Grand Piano and 1 more/);
    h.engine.beat = 5.5;
    frame();
    expect(screen.getByTestId('booth-counter').textContent).toBe('2.2.30:02.8');
    h.engine.soundStatus = { loading: [], failed: ['Harp'] };
    act(() => h.emit());
    fireEvent.click(screen.getByTestId('studio-sound-status'));
    expect(h.engine.retrySounds).toHaveBeenCalled();
    expect([formatPosition(-1, 4), formatTime(8, 120)]).toEqual(['-1.4', '0:04.0']);
  });
});

describe('playing together', () => {
  const session = { id: 's', projectId: 'p', projectName: 'Song', hostUserId: 'u1', startedAt: '', collaborators: [{ userId: 'u1', displayName: 'Naz', role: 'host', colour: '#fff', cursorBeats: 4, selectionTrackId: null }], editLog: [{ seq: 1, userId: 'u1', op: 'add-track', target: null, at: '' }] };

  it('starts, follows and leaves a session', async () => {
    h.answers = { 'collab-session-start': { ok: true, result: { session } } };
    render(<CollabPanel projectId="p" />);
    await screen.findByText('No active session');
    expect((screen.getByText('Join session') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('Your display name'), { target: { value: 'Dutchy' } });
    fireEvent.click(screen.getByText('Start session'));
    await screen.findByText('Live');
    expect(h.run).toHaveBeenLastCalledWith('studio', 'collab-session-start', { projectId: 'p', displayName: 'Dutchy' });
    expect(h.pollOn).toBe(true);
    h.answers = { 'collab-since': { ok: true, result: { entries: [{ seq: 2, userId: 'u2', op: 'move-clip', target: 'c1', at: '' }], latestSeq: 2, collaborators: session.collaborators } } };
    await act(async () => { await h.poll!(); });
    expect(screen.getByText(/move-clip c1/)).toBeTruthy();
    fireEvent.click(screen.getByText('Leave session'));
    await waitFor(() => expect(screen.queryByText('Live')).toBeNull());
  });

  it('joins one that is already running', async () => {
    h.answers = { 'collab-session-get': { ok: true, result: { session } }, 'collab-join': { ok: true, result: { session } } };
    render(<CollabPanel projectId="p" />);
    expect(await screen.findByText('Naz')).toBeTruthy();
    fireEvent.click(screen.getByText('Join session'));
    expect(await screen.findByText('Live')).toBeTruthy();
  });

  it('asks for a project first', async () => {
    render(<CollabPanel />);
    expect(await screen.findByText(/Open a project/)).toBeTruthy();
  });
});

describe('the frame around it', () => {
  it('says the booth is opening', () => {
    render(<StudioDawWorkspace />);
    expect(screen.getByRole('status', { name: 'Opening the booth' })).toBeTruthy();
  });

  it('keeps room for the song\'s own buttons beside its sections', () => {
    const props = { project: song(), playing: false, onEdit: vi.fn(), onSeek: vi.fn(), onPlay: vi.fn(), extra: <button>Open the breakdown</button> };
    render(<SongSections {...(props as unknown as React.ComponentProps<typeof SongSections>)} />);
    expect(screen.getByText('Open the breakdown')).toBeTruthy();
  });
});
