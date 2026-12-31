'use client';

/**
 * The Studio editor: one transport, browser, arrangement/session, an editor
 * pane (piano roll · devices · mixer) and the inspector. All edits go through
 * useStudioProject (undo + autosave); the audio clock never re-renders React.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, AudioLines, Grid3x3, LayoutList, Loader2, Sparkles, Split } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DAWProject, DAWTrack, DAWClip, SynthPreset, TrackRole } from '@/lib/daw/types';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { editorEmptyHint } from '@/lib/daw/editor-hint';
import { assetMeta, newId, trackKind, createTrack, createBus, createVca, effect, createMidiClip, note as mkNote, setTransportBpm, writeTempoPoints, type NewTrackKind } from '@/lib/daw/project';
import { beatsPerBar, bpmAt, projectTempoPoints } from '@/lib/daw/tempo-map';
import { editClipFromKey, rippleDelete } from '@/lib/daw/clip-edit';
import { alignCapture, planRecording, recordingStartBeat } from '@/lib/daw/record-plan';
import { addTake } from '@/lib/daw/takes';
import type { AudioTake } from '@/lib/daw/take-types';
import { detectClipKey } from '@/lib/daw/dsp/pitch/key-detect';
import { isDrumInstrument } from '@/lib/daw/presets';
import { chopSlices, trackSampleChannel, type Chop } from '@/lib/daw/sampler';
import { classifyMusicItem } from '@/lib/daw/music-filter';
import { parseMidiFile } from '@/lib/daw/midi-file';
import { inferRole } from '@/lib/daw/automix';
import { putAudio } from '@/lib/daw/audio-store';
import { applyMade, canApplyMade, type MadeAudio } from '@/lib/daw/vocal/tracks';
import { renderStockSound, stockSound, stockTrackRole } from '@/lib/daw/stock-sounds';
import { effectAudio, effectIdOf, effectSeconds, effectStockId, effectTrackRole, loadEffects } from '@/lib/daw/sounds/effects';
import { addParts, clipForPart, groovePart, grooveSet, partsOf, tempoFor, type GroovePart } from '@/lib/daw/sounds/parts';
import { PreviewPlayer, type PreviewItem } from '@/lib/daw/sounds/preview';
import { studioTransport, browserLocalStore, type LibraryItem, type WaitingSound } from '@/lib/daw/studio-api';
import { resolveAudio } from '@/lib/daw/persistence';
import { useGuest, useGuestAuth } from '@/lib/guest';
import { showToast } from '@/components/common/Toasts';
import { useStudioProject } from './useStudioProject';
import { useWaitingSounds } from './useWaitingSounds';
import { useInputRecorder } from './useInputRecorder';
import { useTransportState } from './engine-hooks';
import { useAutomationWrite } from './useAutomationWrite';
import { TransportBar } from './TransportBar';
import { ArrangeView } from './ArrangeView';
import { SessionGrid } from './SessionGrid';
import { MidiClipPane } from './MidiClipPane';
import { EditorDock } from './EditorDock';
import { DevicePanel } from './DevicePanel';
import { MixerPanel, MASTER_ID } from './MixerPanel';
import { Inspector, MasterPanel } from './Inspector';
import { BrowserPanel, type BrowserPayload } from './BrowserPanel';
import { ExportDialog, AutoMixDialog, VersionsDialog, AskProducerDialog } from './Dialogs';
import { AudioClipPane } from './AudioClipPane';
import { PublishDialog } from './PublishDialog';
import * as ops from './ops';
import { ArrangementSketch } from '../ArrangementSketch';
import { CollabPanel } from '../CollabPanel';
import { StudioKeepMenu } from '../StudioKeepMenu';
import { boothFontVars } from '../booth/boothFonts';
import { ROOM_KEY, parseRoom, roomFromKey, type Room } from '../booth/rooms';
import { SongSections } from '../booth/SongSections';
import { LyricsPad } from '../booth/LyricsPad';
import type { SectionMark } from '@/lib/daw/lyrics';
import { addGroupBus } from '@/lib/daw/groups';
import { Tuner } from '../booth/Tuner';
import { TuneVocal } from '../booth/TuneVocal';
import { FinishVocal } from '../booth/FinishVocal';
import { MatchMaster } from '../booth/MatchMaster';
import { VuMeter } from '../booth/VuMeter';
import { MidiLearn } from '../booth/MidiLearn';
import { ChainShelf } from '../booth/ChainShelf';
import { GroovePicker } from '../booth/GroovePicker';
import { MasterLoudness } from '../booth/MasterLoudness';
import { ReferenceAB } from '../booth/ReferenceAB';
import { SpectrumAnalyzer } from '../booth/SpectrumAnalyzer';
import { ScoreWorld } from '../booth/ScoreWorld';
import '../booth/booth.css';
import { useTakeLane } from './useTakeLane';
import { useCompact } from './useCompact';
import { quietSiteMusic } from '@/lib/daw/quiet-music';
import { detectTempo, projectBpmFrom } from '@/lib/daw/dsp/tempo-detect';
import { decodeWav } from '@/lib/daw/wav';
import { applyStems, runStemSplit, stemJobFraction, stemJobLabel, StemSplitError, type PlacedStem } from '@/lib/daw/stem-split';
import { barTime, beatAt, fetchBreakdown, lineUp, onlyThisSong, type SongBreakdown } from '@/lib/daw/song-breakdown';
import { SongBreakdownPanel, sectionColour } from './SongBreakdownPanel';
import { studio } from '../booth/boothApi';
import { DEMO_SONG, demoBreakdown } from '@/lib/daw/demo-song';
import { applyKept, breakdownFor, breakdownsOf, keepBreakdown, KeepError } from '@/lib/daw/keep-breakdown';
import { blurAfterSpace, spacePlaysFrom } from '@/lib/daw/space-key';
import { patchForInstrumentChange, roleFromFileName, uniqueTrackName } from '@/lib/daw/track-naming';

export const LAST_PROJECT_KEY = 'concord-studio-last-project';

type BottomTab = 'editor' | 'devices';
type DialogKind = null | 'export' | 'automix' | 'versions' | 'producer' | 'publish';

interface RecordingState { trackIds: string[]; beat0Time: number; startBeat: number }

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  // A slider, tick box or button holds no words, so the shortcuts keep working after one is touched.
  if (el instanceof HTMLInputElement && ['range', 'checkbox', 'radio', 'button', 'color', 'file'].includes(el.type)) return false;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export interface StudioEditorProps {
  initial: DAWProject;
  initialRev: number;
  onBack: () => void;
  /** "Break down a song": bring this file in as the song and split it into stems. */
  breakdown?: File | null;
  /** Open this song's breakdown straight away. */
  showBreakdown?: string;
}

export function StudioEditor({ initial, initialRev, onBack, breakdown, showBreakdown }: StudioEditorProps) {
  const api = useStudioProject(initial, initialRev);
  const { project } = api;
  const engine = getStudioEngine();
  const armedAudioId = project.tracks.find((t) => t.armed && trackKind(t) === 'audio')?.id ?? null;
  const rec = useInputRecorder(armedAudioId);
  const { state: transport, launched } = useTransportState();
  const edit = useAutomationWrite(api.edit, engine, transport);
  const [view, setView] = useState<'arrange' | 'session'>('arrange');
  const [room, setRoomState] = useState<Room>(() => {
    try {
      return parseRoom(new URLSearchParams(window.location.search).get('room')) ?? parseRoom(localStorage.getItem(ROOM_KEY)) ?? 'write';
    } catch { return 'write'; }
  });
  const setRoom = useCallback((r: Room) => {
    setRoomState(r);
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('room', r);
      window.history.replaceState(window.history.state, '', u.toString());
      localStorage.setItem(ROOM_KEY, r);
    } catch { /* noop */ }
  }, []);
  // The Write room always shows the arrangement (takes and comping live there).
  const shownView = room === 'write' ? 'arrange' : view;
  const [songSections, setSongSections] = useState<SectionMark[]>([]);
  const [mixPane, setMixPane] = useState<'faders' | 'inserts' | 'master'>('faders');
  const [pane, setPane] = useState<'library' | 'song' | 'track'>(() => (initial.tracks.some((t) => t.clips.length > 0) ? 'song' : 'library'));
  const songTracks = project.tracks.filter((t) => t.type !== 'master').length;
  const [planning, setPlanning] = useState(false);
  const [sectionsRev, setSectionsRev] = useState(0);
  const sectionsChanged = useCallback(() => setSectionsRev((n) => n + 1), []);
  const [bottom, setBottom] = useState<BottomTab>('editor');
  /** A phone shows the song or the open clip, never slivers of both. */
  const phone = useCompact();
  const [editing, setEditing] = useState(false);
  const [selTrack, setSelTrack] = useState<string | null>(() => initial.tracks.find((t) => t.armed)?.id || initial.tracks.find((t) => t.type !== 'master')?.id || null);
  // Open on something to look at: the selected track's first clip.
  const [selClip, setSelClip] = useState<string | null>(() => initial.tracks.find((t) => t.id === selTrack)?.clips[0]?.id || null);
  const [bw, setBw] = useState(28);
  const [metronome, setMetronome] = useState(false);
  const [recording, setRecording] = useState<RecordingState | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [importing, setImporting] = useState(false);
  const takeFileRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef(project);
  // Handlers read the latest project without subscribing the audio clock to React.
  // eslint-disable-next-line react-hooks/refs
  projectRef.current = project;
  const guest = useGuest();
  const { openAuth } = useGuestAuth();
  const recordingRef = useRef<RecordingState | null>(null);
  // eslint-disable-next-line react-hooks/refs
  recordingRef.current = recording;
  /** The person pressed Save. A visitor's work is put on this device first, then they can sign up to keep it. */
  const saveKey = useCallback(() => { void api.saveNow().then(() => { if (guest) openAuth('signup'); }); }, [api, guest, openAuth]);
  const countIn = rec.state.prefs.countInBars;
  const bpb = beatsPerBar(project.timeSignature);

  useEffect(() => { engine.setMetronome(metronome); }, [engine, metronome]);
  useEffect(() => { engine.setMode(shownView); }, [engine, shownView]);
  useEffect(() => () => engine.stop(), [engine]);
  // A brand-new project is created on the server right away (not on first edit).
  useEffect(() => {
    if (initial.id.startsWith('local_')) void api.saveNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Reload-safe: the URL and "last project" always point at the saved project.
  useEffect(() => {
    // A visitor's session is only on this device; its address brings it back after a reload or signing up.
    if (project.id.startsWith('local_') && !guest) return;
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get('project') !== project.id) { u.searchParams.set('project', project.id); window.history.replaceState(window.history.state, '', u.toString()); }
      localStorage.setItem(LAST_PROJECT_KEY, project.id);
    } catch { /* noop */ }
  }, [guest, project.id]);

  const track = project.tracks.find((t) => t.id === selTrack) || null;
  const found = ops.findClip(project, selClip);
  const clip = found?.clip || null;

  // ── edits ──
  const onTrack = useCallback((id: string, patch: Partial<DAWTrack>, key?: string) => {
    if (patch.armed) {
      const t = projectRef.current.tracks.find((x) => x.id === id);
      if (t && trackKind(t) === 'audio' && !rec.isOpen()) void rec.openInput(); // inside the click gesture (Safari/iOS)
      setSelTrack(id);
    }
    // A studio-picked name and role follow a new instrument; a typed name stays.
    const full = typeof patch.instrumentId === 'string' ? { ...patch, ...patchForInstrumentChange(projectRef.current, id, patch.instrumentId) } : patch;
    edit((p) => ops.mapTrack(p, id, (t) => ({ ...t, ...full })), key);
  }, [edit, rec]);
  const onClip = useCallback((patch: Partial<DAWClip>, key?: string) => {
    if (!selClip) return;
    edit((p) => ops.mapClip(p, selClip, (c) => ({ ...c, ...patch })), key);
  }, [edit, selClip]);
  const addTrackOf = useCallback((kind: NewTrackKind, instrumentId?: string) => {
    const { track: t } = ops.addTrack(projectRef.current, kind, instrumentId);
    edit((p) => ({ ...p, tracks: [...p.tracks, { ...t, color: t.color }] }));
    setSelTrack(t.id);
    setSelClip(null);
    return t;
  }, [edit]);

  /** A picked sound arrives with an open clip under it, ready for notes, as one undo step. */
  const addPlayable = useCallback((kind: NewTrackKind, instrumentId?: string) => {
    setPane('song');
    if (kind === 'audio') { addTrackOf(kind, instrumentId); return; }
    const { project: next, track: t } = ops.addTrack(projectRef.current, kind, instrumentId);
    const bar = beatsPerBar(projectRef.current.timeSignature);
    const at = Math.floor(Math.max(0, getStudioEngine().getBeat()) / bar + 1e-6) * bar;
    const r = ops.addPlayableClip(next, t.id, at, kind === 'drums' ? bar : bar * 2);
    edit(() => r.project);
    setSelTrack(t.id);
    setSelClip(r.clip?.id ?? null);
    setBottom('editor');
    setEditing(true);
  }, [addTrackOf, edit]);

  // ── audio import helpers ──
  const storeAudio = useCallback(async (name: string, channels: Float32Array[], sampleRate: number) => {
    const id = newId('aud');
    try {
      await putAudio({ id, projectId: projectRef.current.id, name, sampleRate, channelData: channels, createdAt: Date.now() });
    } catch {
      showToast('warning', 'Could not store audio on this device (private mode or full storage). It will still upload with the next save if the tab stays open.');
    }
    engine.setAudio(id, { channels, sampleRate });
    return { id, meta: assetMeta(id, name, channels, sampleRate) };
  }, [engine]);
  const takes = useTakeLane(projectRef, edit, storeAudio);

  /** Keep what the vocal tools made: hold the audio, store it, and swap it in as one undo step. */
  const keepMade = useCallback(async (made: MadeAudio[], next: DAWProject, from: DAWProject): Promise<boolean> => {
    if (projectRef.current.id !== from.id) return false;
    // The tools take a few seconds; anything changed on those tracks meanwhile wins over them.
    if (!canApplyMade(projectRef.current, next, from)) {
      showToast('warning', 'That track changed while the vocal tools were working, so nothing was replaced. Press it again.');
      return false;
    }
    for (const m of made) engine.setAudio(m.id, m.pcm);
    edit((p) => applyMade(p, next, from));
    let stored = true;
    for (const m of made) {
      await putAudio({ id: m.id, projectId: from.id, name: m.name, sampleRate: m.pcm.sampleRate, channelData: m.pcm.channels, createdAt: Date.now() }).catch(() => { stored = false; });
    }
    if (!stored) showToast('warning', 'Could not store the new recording on this device (private mode or full storage). It will still upload with the next save if the tab stays open.');
    return true;
  }, [edit, engine]);

  /** Load an asset into a sampler track and chop it at its hits. Undo puts the old sample back. */
  const loadIntoSampler = useCallback((trackId: string, assetId: string, name: string, meta?: ReturnType<typeof assetMeta>) => {
    const pcm = engine.audioMap().get(assetId);
    const chop: Chop = { kind: 'transient' };
    const slices = pcm?.channels[0] ? chopSlices(pcm.channels[0], pcm.sampleRate, chop) : [];
    edit((p) => {
      const q: DAWProject = meta ? { ...p, audioAssets: { ...(p.audioAssets || {}), [assetId]: meta }, sampleRate: p.sampleRate || meta.sampleRate } : p;
      return ops.loadSample(q, trackId, assetId, slices);
    });
    setSelTrack(trackId);
    const trackName = projectRef.current.tracks.find((t) => t.id === trackId)?.name || 'the sampler';
    showToast('success', slices.length ? `Loaded "${name}" into ${trackName}, chopped into ${slices.length} slice${slices.length === 1 ? '' : 's'}` : `Loaded "${name}" into ${trackName}`);
  }, [edit, engine]);

  const placeAudio = useCallback((trackId: string | null, beat: number, id: string, meta: ReturnType<typeof assetMeta>, name: string, role?: TrackRole, songBpm?: number, extra?: Partial<DAWClip>) => {
    const dropOn = trackId ? projectRef.current.tracks.find((t) => t.id === trackId) : undefined;
    if (ops.isSamplerTrack(dropOn)) { loadIntoSampler(dropOn!.id, id, name, meta); return; }
    // songBpm: the project takes the imported song's tempo (set in the same edit) so its bars line up.
    const lengthBeats = (meta.duration * (songBpm || bpmAt(projectTempoPoints(projectRef.current), Math.max(0, beat)))) / 60;
    let target = trackId ? projectRef.current.tracks.find((t) => t.id === trackId && trackKind(t) === 'audio') : undefined;
    let newTrack: DAWTrack | null = null;
    if (!target) {
      const p0 = projectRef.current;
      newTrack = createTrack('audio', p0.tracks.length, { name: uniqueTrackName(p0, name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40)), role: role || roleFromFileName(name) });
      target = newTrack;
    }
    const tid = target.id;
    edit((p) => {
      let q: DAWProject = { ...p, audioAssets: { ...(p.audioAssets || {}), [id]: meta }, sampleRate: p.sampleRate || meta.sampleRate };
      if (songBpm) q = setTransportBpm(q, songBpm);
      if (newTrack) q = { ...q, tracks: [...q.tracks, newTrack] };
      const made = ops.addAudioClip(q, tid, Math.max(0, beat), lengthBeats, id, name);
      return made.clip && extra ? ops.mapClip(made.project, made.clip.id, (c) => ({ ...c, ...extra })) : made.project;
    });
    setSelTrack(tid);
  }, [edit, loadIntoSampler]);

  const moveClip = useCallback((clipId: string, trackId: string, beat: number) => {
    const p = projectRef.current;
    const found = ops.findClip(p, clipId);
    if (!found) return;
    const target = p.tracks.find((t) => t.id === trackId);
    const action = ops.clipDropAction(target, found.clip);
    if (action === 'sample' && found.clip.audioBufferId) {
      // The clip stays where it was; the sampler gets a copy of its audio.
      loadIntoSampler(trackId, found.clip.audioBufferId, found.clip.name);
      if (beat !== found.clip.startBeat) edit((q) => ops.moveClip(q, clipId, found.track.id, beat));
      return;
    }
    if (action === 'none') showToast('info', found.clip.type === 'audio' ? 'Audio clips go on audio tracks, or onto a sampler to load it.' : 'MIDI clips go on instrument and drum tracks.');
    edit((q) => ops.moveClip(q, clipId, trackId, beat));
  }, [edit, loadIntoSampler]);

  const importMidi = useCallback((buf: ArrayBuffer, name: string, beat: number) => {
    const parsed = parseMidiFile(buf);
    if (!parsed.tracks.length) { showToast('warning', `${name}: no notes found`); return; }
    edit((p) => {
      const empty = !p.tracks.some((t) => t.clips.length);
      let tracks = [...p.tracks];
      parsed.tracks.forEach((pt) => {
        const label = pt.name || name.replace(/\.[a-z]+$/i, '');
        const t = createTrack(pt.isDrums ? 'drums' : 'instrument', tracks.length, {
          name: uniqueTrackName({ tracks }, label),
          role: pt.isDrums ? 'drums' : roleFromFileName(label) === 'other' ? 'keys' : roleFromFileName(label),
        });
        const len = Math.max(bpb, Math.ceil(Math.max(...pt.notes.map((n) => n.startBeat + n.lengthBeats)) / bpb) * bpb);
        const c = createMidiClip(t, beat, len, pt.notes.map((n) => mkNote(n.pitch, n.startBeat, n.lengthBeats, n.velocity)));
        c.name = pt.name || name;
        tracks = [...tracks, { ...t, clips: [c] }];
      });
      return { ...p, tracks, bpm: empty && parsed.bpm ? Math.round(parsed.bpm * 100) / 100 : p.bpm };
    });
  }, [edit, bpb]);

  const importFiles = useCallback(async (files: File[], trackId: string | null, beat: number): Promise<string[]> => {
    setImporting(true);
    const skipped: string[] = [];
    const placed: string[] = [];
    try {
      let first = true;
      for (const f of files) {
        const kind = classifyMusicItem({ name: f.name, mimeType: f.type });
        if (!kind) { skipped.push(f.name); continue; }
        const buf = await f.arrayBuffer();
        if (kind === 'midi') { importMidi(buf, f.name, beat); continue; }
        if (kind === 'preset') {
          try {
            const pr = JSON.parse(new TextDecoder().decode(buf)) as Partial<SynthPreset>;
            if (!pr || !pr.id || !pr.name || !pr.type) throw new Error('not a preset');
            edit((p) => ({ ...p, synthPresets: { ...p.synthPresets, [pr.id as string]: pr as SynthPreset } }));
            showToast('success', `Preset "${pr.name}" added to Instruments`);
          } catch { skipped.push(f.name); }
          continue;
        }
        if (kind === 'project' || kind === 'music-dtu') { skipped.push(f.name); continue; }
        try {
          const decoded = await engine.ctx.decodeAudioData(buf.slice(0));
          const channels = Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, i) => new Float32Array(decoded.getChannelData(i)));
          // A whole song into an empty session: take its tempo so the grid, loops and MIDI line up with it.
          const p0 = projectRef.current;
          const fresh = first && files.length === 1 && !p0.tracks.some((t) => t.clips.length) && !(p0.arrangement?.tempo || []).length;
          const est = fresh && decoded.duration >= 8 ? detectTempo(channels, decoded.sampleRate) : null;
          const songBpm = est ? projectBpmFrom(est) : undefined;
          const { id, meta } = await storeAudio(f.name, channels, decoded.sampleRate);
          placeAudio(first ? trackId : null, beat, id, meta, f.name, undefined, songBpm);
          placed.push(id);
          if (songBpm) showToast('info', `Tempo set to ${songBpm} BPM from the song. Change it in the transport if it's off.`);
          first = false;
        } catch {
          showToast('error', `${f.name}: this browser can't decode that audio format. Try WAV or MP3.`);
        }
      }
      if (skipped.length) showToast('info', `Skipped (not music): ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`);
    } finally {
      setImporting(false);
    }
    return placed;
  }, [edit, engine, importMidi, placeAudio, storeAudio]);

  // ── what was read out of a split song ──
  const [anatomy, setAnatomy] = useState<{ breakdown: SongBreakdown; name: string } | null>(null);
  const closeAnatomy = useCallback(() => setAnatomy(null), []);
  /** Mark the song's sections on the bar line, unless the person already has some. */
  const markSections = useCallback(async (b: SongBreakdown) => {
    const p = projectRef.current;
    if (!b.sections.length || p.id.startsWith('local_')) return;
    const have = await studio<{ markers: unknown[] }>('markers-list', { projectId: p.id });
    if (!have.ok || have.result?.markers?.length) return;
    for (const s of b.sections) {
      const at = Math.max(0, Math.round(beatAt(p, b, barTime(b, s.start)) * 100) / 100);
      await studio('markers-add', { projectId: p.id, name: s.name, timeBeats: at, colour: sectionColour(s.kind), kind: 'section' });
    }
    sectionsChanged();
  }, [sectionsChanged]);
  const matchSong = useCallback((b: SongBreakdown) => {
    edit((p) => lineUp(p, b));
    setTimeout(() => void markSections(b), 0); // once the clips have moved
  }, [edit, markSections]);
  const openBreakdown = useCallback(async (songId: string, firstTime = false) => {
    try {
      const b = songId === DEMO_SONG.id ? await demoBreakdown() : await fetchBreakdown(projectRef.current.id, songId);
      if (!b) { if (!firstTime) showToast('info', 'This song was split before breakdowns were read. Split it again to get one.'); return; }
      // A session that holds only this song takes on its tempo, key and bars.
      if (firstTime && onlyThisSong(projectRef.current, b)) matchSong(b);
      setAnatomy({ breakdown: b, name: (projectRef.current.audioAssets?.[songId]?.name || 'Song').replace(/\.[a-z0-9]+$/i, '') });
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'The breakdown did not load.');
    }
  }, [matchSong]);

  const shown = useRef(false);
  useEffect(() => {
    if (!showBreakdown || shown.current) return;
    shown.current = true;
    void openBreakdown(showBreakdown);
  }, [openBreakdown, showBreakdown]);

  // ── split a song into stems ──
  // The server splits its stored copy of the clip's audio (studio.stems-split),
  // so the project and that file are saved first. The stems come back as new
  // files in the project; they're loaded here and laid out under the song.
  const [splitting, setSplitting] = useState<{ assetId: string; label: string; done: number } | null>(null);
  const splittingRef = useRef(false);
  const splitAsset = useCallback(async (assetId: string) => {
    if (splittingRef.current) return;
    const meta0 = projectRef.current.audioAssets?.[assetId];
    if (!meta0) { showToast('info', 'Pick an audio clip to split.'); return; }
    if (guest) { showToast('info', 'Splitting your own song needs a free account. This session is kept on this device, and it opens again after you sign up.'); return; }
    if (meta0.stockId) { showToast('info', 'This is already a single part. Split works on songs you bring in.'); return; }
    splittingRef.current = true;
    const say = (label: string, done = 0) => setSplitting({ assetId, label, done });
    // Show the progress on the song's clip in the inspector.
    const src = projectRef.current.tracks.flatMap((t) => t.clips.map((c) => ({ t, c }))).find(({ c }) => c.audioBufferId === assetId);
    if (src) { setSelTrack(src.t.id); setSelClip(src.c.id); }
    showToast('info', 'Taking the song apart. It takes about half as long as the song lasts, and you can keep working meanwhile.');
    try {
      say('Saving the song');
      const ready = () => !projectRef.current.id.startsWith('local_') && !!projectRef.current.audioAssets?.[assetId]?.uploaded;
      for (let waited = 0; !ready(); waited += 1000) {
        if (waited > 15 * 60_000) throw new StemSplitError('The song is still uploading. Try again once the project says Saved.');
        if (waited % 15_000 === 0) void api.saveNow(); // starts the upload; asks again if an earlier pass missed this file
        await new Promise((r) => setTimeout(r, 1000));
      }
      const projectId = projectRef.current.id;
      let hasBreakdown = false;
      const stems = await runStemSplit(projectId, assetId, {
        onState: (j) => { hasBreakdown = !!j.breakdown; say(stemJobLabel(j), stemJobFraction(j)); },
      });
      say('Loading the parts', 0.97);
      const base = (meta0.name || 'Song').replace(/\.[a-z0-9]+$/i, '').slice(0, 40);
      const loaded: PlacedStem[] = [];
      for (const st of stems) {
        const buf = await studioTransport.downloadAudio(projectId, st.assetId);
        if (!buf) throw new StemSplitError('The stems were made but didn\'t download. Try the split again.');
        const { channels, sampleRate } = decodeWav(buf);
        try {
          await putAudio({ id: st.assetId, projectId, name: `${base} ${st.name}`, sampleRate, channelData: channels, createdAt: Date.now() });
        } catch { /* private mode: the server copy is the one that counts */ }
        engine.setAudio(st.assetId, { channels, sampleRate });
        loaded.push({ stem: st.stem, name: st.name, role: st.role, meta: { ...assetMeta(st.assetId, `${base} ${st.name}`, channels, sampleRate), uploaded: true, stem: st.stem, stemOf: assetId } });
      }
      // Every clip of this song gets its stems (normally one).
      const sources = projectRef.current.tracks.flatMap((t) => t.clips.filter((c) => c.audioBufferId === assetId).map((c) => c.id));
      if (!sources.length) throw new StemSplitError('The song\'s clip was removed while it was splitting.');
      let firstTrack: string | undefined;
      edit((p) => sources.reduce((q, cid) => {
        const r = applyStems(q, cid, loaded);
        firstTrack = firstTrack || r.trackIds[0];
        return r.project;
      }, p));
      if (firstTrack) setSelTrack(firstTrack);
      setSelClip(null);
      if (hasBreakdown) { await new Promise((r) => setTimeout(r, 0)); await openBreakdown(assetId, true); }
      showToast('success', `Split into ${loaded.map((l) => l.name.toLowerCase()).join(', ')}. The original is muted on its own track.`);
    } catch (e) {
      const msg = e instanceof StemSplitError ? e.message : 'The split didn\'t work this time.';
      showToast(e instanceof StemSplitError && e.reason === 'no_separator' ? 'info' : 'error', msg);
    } finally {
      splittingRef.current = false;
      setSplitting(null);
    }
  }, [api, edit, engine, guest, openBreakdown]);

  // ── keep a breakdown as DTUs ──
  // The song, each stem and a snapshot of this session become private DTUs
  // (see keep-breakdown.ts). The project is saved first so every file the
  // DTUs point at is on the server.
  const [keeping, setKeeping] = useState<{ assetId: string; label: string } | null>(null);
  const keepingRef = useRef(false);
  const keepAsset = useCallback(async (assetId: string) => {
    if (keepingRef.current) return;
    keepingRef.current = true;
    const say = (label: string) => setKeeping({ assetId, label });
    try {
      say('Saving the project');
      const ready = () => {
        const p = projectRef.current;
        const b = breakdownFor(p, assetId);
        return !p.id.startsWith('local_') && !!b && [b.song, ...b.stems].every((a) => a.uploaded);
      };
      for (let waited = 0; !ready(); waited += 1000) {
        if (waited > 5 * 60_000) throw new KeepError('Some audio is still uploading. Try again once the project says Saved.');
        if (waited % 15_000 === 0) void api.saveNow();
        await new Promise((r) => setTimeout(r, 1000));
      }
      const r = await keepBreakdown(projectRef.current, { only: assetId, onStep: say });
      edit((p) => applyKept(p, r));
      void api.saveNow();
      const stems = Object.keys(r.assetDtus).length - 1;
      showToast('success', r.reused
        ? `Kept a new version of this session. The song and its ${stems} stems were already kept. All private, nothing published.`
        : `Kept privately as DTUs: the song, ${stems} stems and this session. Nothing was published. The stems are in your library for other projects.`);
    } catch (e) {
      showToast('error', `Not kept. ${e instanceof KeepError ? e.message : 'Saving the DTUs didn\'t work this time.'}`);
    } finally {
      keepingRef.current = false;
      setKeeping(null);
    }
  }, [api, edit]);

  // "Break down a song" from the start screen: bring the file in, then split it.
  const breakdownStarted = useRef(false);
  useEffect(() => {
    if (!breakdown || breakdownStarted.current) return;
    breakdownStarted.current = true;
    void (async () => {
      const ids = await importFiles([breakdown], null, 0);
      if (!ids.length) return;
      await new Promise((r) => setTimeout(r, 0)); // let the clip land in the project
      await splitAsset(ids[0]);
    })();
  }, [breakdown, importFiles, splitAsset]);

  const placeLibraryItem = useCallback(async (item: LibraryItem, trackId: string | null, beat: number) => {
    if (!item.url) { showToast('info', `"${item.title}" has no audio file attached yet.`); return; }
    try {
      const r = await fetch(item.url, { credentials: 'include' });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      const ext = item.kind === 'midi' ? '.mid' : '';
      // Library files are audio or MIDI by construction (see placeableItems); keep the
      // type music-shaped even when the server answers application/octet-stream.
      const type = item.kind === 'midi' ? 'audio/midi' : blob.type.startsWith('audio/') ? blob.type : 'audio/x-unknown';
      await importFiles([new File([blob], `${item.title}${ext}`, { type })], trackId, beat);
    } catch {
      showToast('error', `Couldn't load "${item.title}"`);
    }
  }, [importFiles]);

  // ── stock sounds ──
  const placeStock = useCallback(async (stockId: string, trackId: string | null, beat: number) => {
    const s = stockSound(stockId);
    if (!s) return;
    const role = stockTrackRole(s.category);
    // Reuse the asset if this song already has the sound loaded, so ten kicks are one file, not ten.
    const have = Object.values(projectRef.current.audioAssets || {}).find((a) => a.stockId === stockId && engine.audioMap().has(a.id));
    if (have) { placeAudio(trackId, beat, have.id, have, s.name, role); return; }
    const r = renderStockSound(stockId, engine.ctx.sampleRate);
    if (!r) { showToast('error', `Couldn't make "${s.name}"`); return; }
    // Copy: the render is cached and shared, and clip edits must not change the cache.
    const { id, meta } = await storeAudio(s.name, r.channels.map((c) => c.slice()), r.sampleRate);
    placeAudio(trackId, beat, id, { ...meta, stockId }, s.name, role);
  }, [engine, placeAudio, storeAudio]);

  // ── the sound library: hear it, then add it ──
  const [player] = useState(() => new PreviewPlayer(getStudioEngine));
  const preview = useSyncExternalStore(player.subscribe, player.snapshot, () => null);
  const onPreview = useCallback(async (item: PreviewItem | null) => {
    if (!item) { player.stop(); return; }
    await player.play(item);
    if (player.state?.error) { showToast('error', player.state.error); player.stop(); }
  }, [player]);
  // Starting or stopping the song ends whatever was being auditioned.
  useEffect(() => () => player.stop(), [player, transport]);
  useEffect(() => () => player.dispose(), [player]);

  const placeEffect = useCallback(async (effectId: string, trackId: string | null | 'auto', beat: number, bars?: number) => {
    try {
      const e = (await loadEffects()).find((x) => x.id === effectId);
      if (!e) throw new Error('That sound is not in the library any more.');
      const stockId = effectStockId(effectId);
      const bpm = bpmAt(projectTempoPoints(projectRef.current), Math.max(0, beat));
      const own = (effectSeconds(e) * bpm) / 60;
      // A background covers whole bars, four at least; drag its edge to run it as long as you like.
      const extra = e.loop ? { seamless: true, lengthBeats: (bars ?? Math.max(4, Math.ceil(own / bpb))) * bpb } : {};
      const where = () => (trackId === 'auto' ? ops.effectTrackFor(projectRef.current, selTrack, beat, own, !!e.loop) : trackId);
      const have = Object.values(projectRef.current.audioAssets || {}).find((a) => a.stockId === stockId && engine.audioMap().has(a.id));
      if (have) { player.stop(); placeAudio(where(), beat, have.id, have, e.name, effectTrackRole(), undefined, extra); return true; }
      const r = await effectAudio(engine.ctx, effectId);
      const { id, meta } = await storeAudio(e.name, r.channels.map((c) => c.slice()), r.sampleRate);
      player.stop();
      placeAudio(where(), beat, id, { ...meta, stockId }, e.name, effectTrackRole(), undefined, extra);
      return true;
    } catch (err) {
      showToast('error', `Couldn't add that sound. ${err instanceof Error ? err.message : 'Check your connection and try again.'}`);
      return false;
    }
  }, [bpb, engine, placeAudio, player, selTrack, storeAudio]);

  const addGrooves = useCallback((parts: GroovePart[], beat: number, bars?: number) => {
    if (!parts.length) return;
    player.stop();
    const p0 = projectRef.current;
    const bpm = tempoFor(p0, p0.bpm, parts[0].set);
    const made = addParts(p0, parts, Math.max(0, beat), bars);
    const tracks = made.project.tracks.filter((t) => made.trackIds.includes(t.id));
    edit((p) => {
      const q: DAWProject = { ...p, tracks: [...p.tracks, ...tracks], drumPatterns: { ...(p.drumPatterns || {}), ...Object.fromEntries(Object.entries(made.project.drumPatterns || {}).filter(([id]) => !p0.drumPatterns?.[id])) } };
      return bpm !== p0.bpm ? setTransportBpm(q, bpm) : q;
    });
    setSelTrack(tracks[0].id);
    setSelClip(tracks[0].clips[0]?.id || null);
    if (bpm !== p0.bpm) showToast('info', `Tempo set to ${bpm} BPM for ${parts[0].set.name}.`);
  }, [edit, player]);
  // ── sounds an agent chose for this song ──
  const placeWaiting = useCallback(async (s: WaitingSound): Promise<boolean> => {
    const beat = (s.bar - 1) * bpb;
    if (s.kind === 'effect') {
      const id = effectIdOf(s.sound);
      if (!id || !(await placeEffect(id, 'auto', beat, s.bars))) return false;
    } else if (s.kind === 'groove' || s.kind === 'part') {
      const set = s.kind === 'groove' ? grooveSet(s.sound.slice('groove:'.length)) : undefined;
      const one = groovePart(s.sound);
      const parts = set ? partsOf(set) : one ? [one] : [];
      if (!parts.length) return false;
      addGrooves(parts, beat, s.bars);
    } else {
      const notes = (s.notes || []).map((n) => mkNote(n.pitch, n.start, n.length, n.velocity));
      const end = Math.max(0, ...notes.map((n) => n.startBeat + n.lengthBeats));
      const t = addTrackOf(isDrumInstrument(s.sound) ? 'drums' : 'instrument', s.sound);
      const c = createMidiClip(t, beat, (s.bars ?? Math.max(1, Math.ceil(end / bpb - 1e-6))) * bpb, notes);
      edit((p) => ops.mapTrack(p, t.id, (x) => ({ ...x, clips: [...x.clips, { ...c, name: s.name }] })));
      setSelClip(c.id);
    }
    api.replace((p) => ({ ...p, placed: [...(p.placed || []), s.id].slice(-200) }));
    return true;
  }, [addGrooves, addTrackOf, api, bpb, edit, placeEffect]);
  const placedIds = useCallback(() => projectRef.current.placed || [], []);
  useWaitingSounds({ projectId: project.id, busy: !!recording, placed: placedIds, place: placeWaiting, save: api.saved });

  const barAt = useCallback((beat: number) => Math.floor(Math.max(0, beat) / bpb + 1e-6) * bpb, [bpb]);

  const onDropItem = useCallback((trackId: string | null, beat: number, payload: string) => {
    let data: BrowserPayload | null = null;
    try { data = JSON.parse(payload) as BrowserPayload; } catch { return; }
    if (data.type === 'instrument' && data.instrumentId) {
      const t = trackId ? projectRef.current.tracks.find((x) => x.id === trackId) : null;
      const wantDrums = isDrumInstrument(data.instrumentId);
      if (t && trackKind(t) !== 'audio' && (trackKind(t) === 'drums') === wantDrums) onTrack(t.id, { instrumentId: data.instrumentId });
      else addTrackOf(wantDrums ? 'drums' : 'instrument', data.instrumentId);
    } else if (data.type === 'library' && data.item) {
      void placeLibraryItem(data.item, trackId, beat);
    } else if (data.type === 'stock' && data.stockId) {
      void placeStock(data.stockId, trackId, beat);
    } else if (data.type === 'effect' && data.effectId) {
      void placeEffect(data.effectId, trackId, beat);
    } else if (data.type === 'part' && data.partId) {
      const part = groovePart(data.partId);
      if (!part) return;
      // On a track of the same kind the part plays that track's sound; anywhere else it brings its own.
      const t = trackId ? projectRef.current.tracks.find((x) => x.id === trackId) : undefined;
      const wantDrums = part.kind === 'drums' || part.kind === 'drums2';
      if (!t || trackKind(t) !== (wantDrums ? 'drums' : 'instrument')) { addGrooves([part], beat); return; }
      const { clip: c, pattern } = clipForPart(part, projectRef.current, t, Math.max(0, beat));
      edit((p) => ops.mapTrack(pattern ? { ...p, drumPatterns: { ...(p.drumPatterns || {}), [pattern.id]: pattern } } : p, t.id, (x) => ({ ...x, clips: [...x.clips, c] })));
      setSelTrack(t.id);
      setSelClip(c.id);
    }
  }, [addGrooves, addTrackOf, edit, onTrack, placeEffect, placeLibraryItem, placeStock]);

  // ── recording ──
  const startRecording = useCallback(async () => {
    await engine.resume();
    let p = projectRef.current;
    let targets = p.tracks.filter((t) => t.armed && trackKind(t) === 'audio').map((t) => t.id);
    if (!targets.length) {
      const sel = p.tracks.find((t) => t.id === selTrack);
      if (sel && trackKind(sel) === 'audio') {
        targets = [sel.id];
        edit((q) => ops.mapTrack(q, sel.id, (t) => ({ ...t, armed: true })));
      } else {
        const t = { ...createTrack('audio', p.tracks.length, { name: uniqueTrackName(p, 'Vocal'), role: 'vocal' }), armed: true };
        edit((q) => ({ ...q, tracks: [...q.tracks, t] }));
        targets = [t.id];
        setSelTrack(t.id);
      }
    }
    if (!rec.isOpen()) {
      const ok = await rec.openInput();
      if (!ok) { showToast('error', 'Microphone not available — see the Input panel on the right for how to fix it.'); return; }
    }
    if (view === 'session') setView('arrange');
    p = projectRef.current;
    const planned = recordingStartBeat(Math.max(0, engine.getBeat()), p.transport, beatsPerBar(p.timeSignature));
    if (planned.error) { showToast('error', planned.error); return; }
    const startBeat = planned.startBeat;
    engine.stop();
    if (!rec.start()) { showToast('error', 'Input is not ready yet. Try again.'); return; }
    const beat0Time = await engine.play(startBeat, { countInBars: countIn, noLoop: planned.noLoop });
    setRecording({ trackIds: targets, beat0Time, startBeat });
  }, [countIn, edit, engine, rec, selTrack, view]);

  const finishRecording = useCallback(async () => {
    const r = recordingRef.current;
    if (!r) return;
    setRecording(null);
    const take = rec.stop();
    engine.stop();
    engine.seek(r.startBeat);
    if (!take) { showToast('warning', 'Nothing was captured. Check the input meter.'); return; }
    const map = projectTempoPoints(projectRef.current);
    const sr = take.sampleRate;
    const aligned = alignCapture({ channels: take.channels, sampleRate: sr, startTime: take.startTime, beat0Time: r.beat0Time, startBeat: r.startBeat, points: map });
    if ('error' in aligned) { showToast('info', 'Take too short — stopped during the count-in.'); return; }
    const { channels, startBeat } = aligned;
    const planned = planRecording({ channels, sampleRate: sr, startBeat, transport: projectRef.current.transport, points: map });
    if (!planned.pieces.length) { showToast('warning', planned.error || 'Nothing was captured.'); return; }
    const baseN = Object.keys(projectRef.current.audioAssets || {}).length;
    const stored: Array<{ id: string; meta: ReturnType<typeof assetMeta>; piece: typeof planned.pieces[number]; name: string }> = [];
    for (let i = 0; i < planned.pieces.length; i++) {
      const piece = planned.pieces[i];
      const name = piece.nameSuffix ? `Take ${baseN + i + 1} ${piece.nameSuffix}` : `Take ${baseN + 1}`;
      const saved = await storeAudio(name, piece.channels, sr);
      stored.push({ ...saved, piece, name });
    }
    edit((p) => {
      let q: DAWProject = { ...p, audioAssets: { ...(p.audioAssets || {}) }, sampleRate: p.sampleRate || sr };
      for (const item of stored) q = { ...q, audioAssets: { ...(q.audioAssets || {}), [item.id]: item.meta } };
      for (const tid of r.trackIds) {
        for (const item of stored) {
          if (item.piece.asTake) {
            const take: AudioTake = {
              id: newId('take'),
              audioBufferId: item.id,
              startBeat: item.piece.startBeat,
              lengthBeats: item.piece.lengthBeats,
              offsetSec: 0,
              name: item.name,
              createdAt: Date.now(),
            };
            q = ops.mapTrack(q, tid, (t) => addTake(t, take, true));
          } else {
            q = ops.addAudioClip(q, tid, item.piece.startBeat, item.piece.lengthBeats, item.id, item.name).project;
          }
        }
      }
      return q;
    });
    const label = stored.length === 1 ? stored[0].name : `${stored.length} takes`;
    showToast('success', `${label} saved`);
  }, [edit, engine, rec, storeAudio]);

  // ── transport ──
  const onPlay = useCallback(() => { void quietSiteMusic(); void engine.play(shownView === 'session' ? 0 : engine.getBeat()); }, [engine, shownView]);
  const onStop = useCallback(() => {
    if (recordingRef.current) { void finishRecording(); return; }
    if (engine.isPlaying) engine.stop(); else engine.seek(0);
  }, [engine, finishRecording]);
  // The mic or interface went away mid-take: keep what was sung and say so,
  // rather than leave the song playing into a dead input.
  const inputLost = !!recording && !rec.state.open && !!rec.state.error;
  useEffect(() => {
    if (!inputLost) return;
    showToast('warning', 'Your input disconnected. The take up to that point is saved.');
    void finishRecording();
  }, [inputLost, finishRecording]);
  const onRecord = useCallback(() => {
    if (recordingRef.current) { void finishRecording(); return; }
    void quietSiteMusic();
    void startRecording();
  }, [finishRecording, startRecording]);
  const toggleLoop = useCallback(() => edit((p) => {
    const t = p.transport;
    const end = t.loopEnd > t.loopStart ? t.loopEnd : t.loopStart + bpb * 4;
    return { ...p, transport: { ...t, loopEnabled: !t.loopEnabled, loopEnd: end } };
  }), [edit, bpb]);

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialog) return;
      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey && spacePlaysFrom(e.target)) {
        e.preventDefault();
        // A clicked checkbox or button would still act on key-up; move focus off it.
        if (e.target instanceof HTMLElement && blurAfterSpace(e.target)) e.target.blur();
        if (engine.isPlaying || recordingRef.current) onStop(); else onPlay();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      // A dropdown keeps plain letters for itself, but has no undo of its own.
      if (isTyping(e.target) && !(mod && (e.target as HTMLElement).tagName === 'SELECT')) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) api.redo(); else api.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); api.redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveKey(); return; }
      if (mod && e.key.toLowerCase() === 'd' && selClip) {
        e.preventDefault();
        const r = ops.duplicateClip(projectRef.current, selClip);
        if (r.clip) { edit(() => r.project); setSelClip(r.clip.id); }
        return;
      }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selClip) { e.preventDefault(); edit((p) => (e.shiftKey ? rippleDelete(p, selClip) : ops.deleteClip(p, selClip))); setSelClip(null); return; }
      if (selClip) {
        const next = editClipFromKey(projectRef.current, selClip, e.key, e.altKey, e.shiftKey, Math.max(0, engine.getBeat()), 60 / (projectRef.current.bpm || 120));
        if (next && next !== projectRef.current) { e.preventDefault(); edit(() => next); return; }
      }
      const k = e.key.toLowerCase();
      const toRoom = roomFromKey(e.key);
      if (toRoom) { e.preventDefault(); setRoom(toRoom); return; }
      if (e.key === 'Escape' && selClip) { e.preventDefault(); setSelClip(null); return; }
      if (k === 'r') { e.preventDefault(); onRecord(); }
      else if (k === 'l') { e.preventDefault(); toggleLoop(); }
      else if (k === 'k') { e.preventDefault(); setMetronome((m) => !m); }
      // Tab and Shift+Tab move focus through the toolbar and tracks.
      // Arrange / Session is the pair of buttons, not a key that swallows Tab.
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api, dialog, edit, engine, onPlay, onRecord, onStop, saveKey, selClip, setRoom, toggleLoop]);

  // Unsaved-work guard while a save is pending.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (recordingRef.current || api.save.status === 'saving' || api.save.status === 'unsaved' || api.save.status === 'waiting') { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [api.save.status]);

  const back = useCallback(() => { engine.stop(); void api.saveNow().finally(onBack); }, [api, engine, onBack]);
  const playhead = () => Math.max(0, engine.getBeat());

  const tabs: Array<[BottomTab, string]> = [['editor', clip?.type === 'audio' ? 'Clip' : isDrumInstrument(track?.instrumentId) ? 'Drum pads' : 'Piano roll'], ['devices', 'Devices']];
  const armedTrack = project.tracks.find((t) => t.id === armedAudioId) || null;
  const vocalFx = (track?.type === 'audio' ? track : armedTrack)?.effectChain.find((e) => e.type === 'pitchCorrect' && e.enabled !== false)?.id ?? null;
  const loopRange = (s: number, e: number) => edit((p) => ({ ...p, transport: { ...p.transport, loopEnabled: true, loopStart: s, loopEnd: Math.max(e, s + 1) } }));
  /** Picking another track drops a clip selected on a different track, so the inspector follows the track. */
  const selectTrack = (id: string) => { setSelTrack(id); setSelClip((c) => ops.clipOnTrack(projectRef.current, c, id)); };
  const selectClip = (id: string | null) => { setSelClip(id); if (id) { const f = ops.findClip(projectRef.current, id); if (f) setSelTrack(f.track.id); setBottom('editor'); } };

  const duplicateClip = (id: string) => { const r = ops.duplicateClip(projectRef.current, id); if (r.clip) { edit(() => r.project); setSelClip(r.clip.id); } };

  const arrange = (
    <ArrangeView
      project={project}
      beatWidth={bw}
      selectedTrackId={selTrack}
      selectedClipId={selClip}
      recordingTrackIds={recording?.trackIds || []}
      onSelectTrack={selectTrack}
      onSelectClip={selectClip}
      onAddTrack={(k) => addPlayable(k)}
      onCreateClip={(tid, clicked) => { const beat = ops.newClipStart(projectRef.current, tid, clicked); if (beat === null) return; const r = ops.addPlayableClip(projectRef.current, tid, beat, bpb); if (r.clip) { edit(() => r.project); setSelClip(r.clip.id); setSelTrack(tid); setBottom('editor'); setEditing(true); } }}
      onMoveClip={moveClip}
      onResizeClip={(cid, len) => edit((p) => ops.resizeClip(p, cid, len))}
      onPatchClip={(cid, patch) => edit((p) => ops.mapClip(p, cid, (c) => ({ ...c, ...patch })))}
      onSeek={(b) => engine.seek(b)}
      onSetLoop={(s, e) => edit((p) => ({ ...p, transport: { ...p.transport, loopEnabled: true, loopStart: s, loopEnd: e } }))}
      onTrackChange={onTrack}
      onDropFiles={(tid, beat, files) => void importFiles(files, tid, beat)}
      onDropItem={onDropItem}
      onZoom={setBw}
      onTempo={(points) => edit((p) => writeTempoPoints(p, points), 'tempo')}
      audition={takes.audition}
      onAuditionTake={takes.onAudition}
      onSwipeTake={takes.onSwipe}
      onRenameTake={takes.onRename}
      onDeleteTake={takes.onDelete}
      onStarTake={takes.onStar}
      onCycleTake={takes.onCycle}
      onFlattenComp={(id) => void takes.onFlatten(id)}
      onDuplicateClip={duplicateClip}
      onOpen={(tab) => { setBottom(tab); setEditing(true); }}
      onDeleteClip={(id) => { edit((p) => ops.deleteClip(p, id)); setSelClip(null); }}
    />
  );

  const session = (
    <SessionGrid
      project={project}
      launched={launched}
      selectedClipId={selClip}
      selectedTrackId={selTrack}
      onSelectTrack={selectTrack}
      onSelectClip={(id) => { selectClip(id); if (id) setEditing(true); }}
      onCreateClip={(tid, slot) => { const r = ops.addPlayableClip(projectRef.current, tid, 0, bpb, slot); if (r.clip) { edit(() => r.project); setSelClip(r.clip.id); setSelTrack(tid); setBottom('editor'); setEditing(true); } }}
      onLaunchClip={(tid, cid) => void engine.launchClip(tid, cid)}
      onStopTrack={(tid) => engine.stopTrackClip(tid)}
      onLaunchScene={(slot) => {
        const map: Record<string, string> = {};
        for (const t of projectRef.current.tracks) { const c = t.clips.find((x) => x.slot === slot); if (c) map[t.id] = c.id; }
        void engine.launchScene(map);
      }}
      onAddTrack={(k) => addTrackOf(k)}
      onDropFiles={(tid, slot, files) => void importFiles(files, tid, 0).then(() => {
        // Imported clip lands at beat 0 of the arrangement; move the newest clip of that track into the slot.
        edit((p) => ops.mapTrack(p, tid, (t) => { const last = t.clips[t.clips.length - 1]; return last && last.slot === undefined ? { ...t, clips: t.clips.map((c) => (c.id === last.id ? { ...c, slot } : c)) } : t; }));
      })}
    />
  );

  const clipEditor = clip && found && clip.type !== 'audio' ? (
    <MidiClipPane
      project={project}
      track={found.track}
      clip={clip}
      playing={transport !== 'stopped'}
      getBeat={() => engine.getBeat()}
      onEdit={(fn, key) => edit(fn, key)}
      onAudition={(pitch, vel) => engine.previewNote(found.track.id, pitch, vel)}
      onInstrument={(instrumentId) => onTrack(found.track.id, { instrumentId })}
      history={{ canUndo: api.canUndo, canRedo: api.canRedo, undo: api.undo, redo: api.redo }}
    />
  ) : clip && clip.type === 'audio' ? (
    <AudioClipPane
      clip={clip}
      project={project}
      pcm={clip.audioBufferId ? engine.audioMap().get(clip.audioBufferId) || null : null}
      onEdits={(doc, key) => edit((p) => ops.mapClip(p, clip.id, (c) => ({ ...c, pitchEdits: doc || undefined })), key)}
      onClip={(patch, key) => edit((p) => ops.mapClip(p, clip.id, (c) => ({ ...c, ...patch })), key)}
      onProject={(next) => edit(() => next)}
    />
  ) : (
    <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-600">
      {editorEmptyHint(project, track)}
    </div>
  );

  const devices = selTrack === MASTER_ID ? (
    <MasterPanel
      project={project}
      onMastering={(m, key) => edit((p) => ({ ...p, masteringChain: m }), key)}
      onInserts={(fx, key) => edit((p) => ({ ...p, masterBus: { ...p.masterBus, inserts: fx } }), key)}
    />
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      <ChainShelf track={track} onEffects={(fx, key) => track && edit((p) => ops.setEffects(p, track.id, fx), key)} />
      <div className="min-h-0 flex-1">
        <DevicePanel
          project={project}
          track={track}
          sample={trackSampleChannel(track, engine.audioMap())}
          onTrack={(patch, key) => track && onTrack(track.id, patch, key)}
          onEffects={(fx, key) => track && edit((p) => ops.setEffects(p, track.id, fx), key)}
          onPreset={(pr, key) => edit((p) => ({ ...p, synthPresets: { ...p.synthPresets, [pr.id]: pr } }), key)}
          onForkPreset={() => track && edit((p) => ops.forkTrackPreset(p, track.id))}
          onLoadSample={(assetId) => track && loadIntoSampler(track.id, assetId, project.audioAssets?.[assetId]?.name || 'sample')}
          onAudition={(pitch) => track && engine.previewNote(track.id, pitch, 110)}
          onDropItem={(payload) => track && onDropItem(track.id, playhead(), payload)}
          onImportFile={(file) => track && void importFiles([file], track.id, playhead())}
        />
      </div>
    </div>
  );

  /** The open clip, or its track's devices, filling a phone with a way back to the song. */
  const alone = phone && editing ? (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bo-console)]" data-testid="studio-phone-editor">
      <div className="flex h-12 flex-shrink-0 items-center gap-1 border-b border-white/5 px-1.5 text-xs">
        <button type="button" onClick={() => setEditing(false)} className="bo-key flex h-11 items-center gap-1 rounded px-2.5 text-sm" data-testid="studio-back-to-song"><ChevronLeft className="h-4 w-4" aria-hidden /> Song</button>
        <span className="ml-auto" />
        {tabs.map(([t, label]) => (
          <button key={t} type="button" onClick={() => setBottom(t)} aria-pressed={bottom === t} className={cn('h-11 rounded px-3', bottom === t ? 'bg-white/10 text-white' : 'text-zinc-400')} data-testid={`studio-tab-${t}`}>{label}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1">{bottom === 'editor' ? clipEditor : devices}</div>
    </div>
  ) : null;

  const inspector = (
    <Inspector
      project={project}
      track={track}
      clip={clip}
      recorder={rec}
      onTrack={(patch, key) => track && onTrack(track.id, patch, key)}
      onClip={onClip}
      onDeleteTrack={() => { if (!track) return; edit((p) => ops.removeTrack(p, track.id)); setSelTrack(null); setSelClip(null); }}
      onDuplicateTrack={() => track && edit((p) => ops.duplicateTrack(p, track.id))}
      onTransport={(patch) => edit((p) => ({ ...p, transport: { ...p.transport, ...patch } }))}
      onProject={(next) => edit(() => next)}
      onFinishVocal={track && inferRole(track) === 'vocal' ? () => setRoom('write') : undefined}
      onSplitStems={clip?.type === 'audio' && clip.audioBufferId && !splitting ? () => void splitAsset(clip.audioBufferId!) : undefined}
      onBreakdown={clip?.audioBufferId && breakdownFor(project, clip.audioBufferId) ? () => void openBreakdown(breakdownFor(project, clip.audioBufferId!)!.song.id) : undefined}
      splitting={splitting && clip?.audioBufferId === splitting.assetId ? splitting.label : null}
      onKeep={clip?.audioBufferId && !project.audioAssets?.[clip.audioBufferId]?.stockId && !keeping && !splitting && breakdownFor(project, clip.audioBufferId) ? () => void keepAsset(clip.audioBufferId!) : undefined}
      keeping={keeping && clip?.audioBufferId && breakdownFor(project, clip.audioBufferId)?.song.id === breakdownFor(project, keeping.assetId)?.song.id ? keeping.label : null}
      kept={!!(clip?.audioBufferId && breakdownFor(project, clip.audioBufferId)?.song.dtuId)}
    />
  );

  // Beside the song's sections: open its breakdown, or take a whole song apart.
  const brokenDown = (clip?.audioBufferId && breakdownFor(project, clip.audioBufferId)) || breakdownsOf(project)[0] || null;
  const wholeSong = clip?.type === 'audio' && clip.audioBufferId && !project.audioAssets?.[clip.audioBufferId]?.stockId && (project.audioAssets?.[clip.audioBufferId]?.duration || 0) >= 30 ? clip.audioBufferId : null;
  const songKey = brokenDown ? (
    <button type="button" onClick={() => void openBreakdown(brokenDown.song.id)} className="bo-key flex h-6 items-center gap-1 rounded px-2 text-[10px]" title="Sections, chords, loops, pads and downloads from this song" data-testid="booth-breakdown"><AudioLines className="h-3 w-3" aria-hidden /> Breakdown</button>
  ) : wholeSong && !splitting ? (
    <button type="button" onClick={() => void splitAsset(wholeSong)} className="bo-key flex h-6 items-center gap-1 rounded px-2 text-[10px]" title="Split this song into vocals, drums, bass and music, and read its tempo, key, sections and chords" data-testid="booth-take-apart"><Split className="h-3 w-3" aria-hidden /> Take it apart</button>
  ) : null;

  const rail = 'flex w-full flex-shrink-0 flex-col gap-2 border-white/5 bg-[var(--bo-console)] p-2 sm:w-80 sm:overflow-y-auto sm:border-l';

  return (
    <div className={cn('booth flex h-full min-h-0 flex-col', boothFontVars)} data-room={room} data-testid="studio-editor">
      <TransportBar
        project={project}
        room={room}
        onRoom={setRoom}
        transport={transport}
        recording={!!recording}
        metronome={metronome}
        save={api.save}
        canUndo={api.canUndo}
        canRedo={api.canRedo}
        onBack={back}
        onPlay={onPlay}
        onStop={onStop}
        onRecord={onRecord}
        onToggleLoop={toggleLoop}
        onToggleMetronome={() => setMetronome((m) => !m)}
        onBpm={(bpm) => edit((p) => setTransportBpm(p, bpm), 'bpm')}
        onTimeSignature={(beats, unit) => edit((p) => ({ ...p, timeSignature: [Math.max(1, Math.min(16, Math.round(beats) || 4)), [2, 4, 8, 16].includes(unit) ? unit : 4] }))}
        onKeyScale={(key, scale, scaleMask) => edit((p) => ({ ...p, key, scale, scaleMask }), 'key')}
        onDetectKey={() => detectClipKey(project, selClip, engine.audioMap())}
        onRename={(title) => edit((p) => ({ ...p, title }), 'title')}
        onUndo={api.undo}
        steps={api.steps}
        onUndoTo={api.undoTo}
        onRedo={api.redo}
        onSaveNow={saveKey}
        onVersions={() => setDialog('versions')}
        onAutoMix={() => setDialog('automix')}
        onExport={() => setDialog('export')}
        onPublish={() => (guest ? saveKey() : setDialog('publish'))}
      />

      {splitting && (
        <div role="status" className="relative flex h-8 flex-shrink-0 items-center gap-2 overflow-hidden border-b border-[var(--bo-edge)] bg-[var(--bo-console)] px-3 text-xs text-[var(--bo-soft)]" data-testid="studio-split-progress">
          <span className="absolute inset-y-0 left-0 bg-[var(--bo-amber-soft)] transition-[width] duration-700" style={{ width: `${Math.round(splitting.done * 100)}%` }} aria-hidden />
          <Loader2 className="relative h-3.5 w-3.5 flex-shrink-0 animate-spin text-[var(--bo-amber)]" aria-hidden />
          <span className="relative min-w-0 truncate">{splitting.label}</span>
          <span className="relative ml-auto hidden flex-shrink-0 text-[11px] text-[var(--bo-muted)] sm:inline">Keep working. It opens when it&apos;s ready.</span>
        </div>
      )}

      {room === 'write' && (
        // Write: the take on the timeline, song sections above it, and the booth rail (record, tuner, tune, session).
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto sm:flex-row sm:overflow-hidden" data-testid="booth-write">
          <div className="flex min-h-[460px] min-w-0 flex-1 flex-col sm:min-h-0">
            <SongSections key={project.id} projectId={project.id} beatsPerBar={bpb} onLoop={loopRange} onSections={setSongSections} rev={sectionsRev} planOpen={planning} onPlan={() => setPlanning((v) => !v)} extra={songKey} />
            {planning && (
              <div className="max-h-[46%] flex-shrink-0 overflow-y-auto border-b border-white/5 bg-[var(--bo-console)] p-2" data-testid="studio-arrangement-sketch">
                <ArrangementSketch projectId={project.id} hostPicksProject pins={false} onChanged={sectionsChanged} />
              </div>
            )}
            <div className={cn('min-h-0 flex-1', alone && 'hidden')}>{arrange}</div>
            {alone}
            {clip && !phone && <EditorDock id="write" defaultPct={34} testId="studio-dock-write">{clipEditor}</EditorDock>}
          </div>
          <aside className={rail} aria-label="Booth">
            <section className="bo-metal flex items-center gap-3 rounded-lg border p-2.5" data-testid="booth-record">
              <button
                type="button"
                onClick={onRecord}
                aria-pressed={!!recording}
                aria-label={recording ? 'Stop recording' : 'Record'}
                className="bo-key flex h-16 w-16 flex-shrink-0 flex-col items-center justify-center gap-1 rounded-full"
                data-testid="booth-record-key"
              >
                <span className="bo-rec-light h-5 w-5 rounded-full" data-on={recording ? 'true' : 'false'} aria-hidden />
                <span className="text-[10px]">{recording ? 'Stop' : 'Rec'}</span>
              </button>
              <div className="min-w-0 flex-1">
                <div className="bo-on-air bo-engrave text-sm" data-on={recording ? 'true' : 'false'}>{recording ? 'On air' : 'Standby'}</div>
                <div className="truncate text-[11px] text-zinc-400">
                  {armedTrack ? <>Recording onto <span className="bo-scribble px-1 text-xs">{armedTrack.name}</span></> : 'Arm a track (the red dot on its header) to record.'}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <select value={countIn} onChange={(e) => void rec.setPrefs({ countInBars: Number(e.target.value) })} className="h-6 rounded bg-black/40 px-1 text-[11px] text-zinc-200 outline-none" aria-label="Count-in before recording" data-testid="booth-count-in">
                    <option value={0}>No count-in</option>
                    <option value={1}>1-bar count-in</option>
                    <option value={2}>2-bar count-in</option>
                  </select>
                  <button type="button" onClick={() => takeFileRef.current?.click()} disabled={importing} className="h-6 rounded px-1.5 text-[11px] text-zinc-300 underline-offset-2 hover:underline disabled:opacity-50" data-testid="booth-import-take">
                    {importing ? 'Importing…' : 'Import a take'}
                  </button>
                  <input ref={takeFileRef} type="file" accept="audio/*" multiple className="hidden" aria-label="Import a recorded take" onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    const target = track && trackKind(track) === 'audio' ? track.id : armedAudioId;
                    if (files.length) void importFiles(files, target, playhead());
                  }} />
                </div>
              </div>
            </section>
            <div className="flex justify-center"><VuMeter read={() => rec.getLevel().rmsDb} label="Mic in" testId="booth-mic-vu" /></div>
            <FinishVocal key={`finish-${track?.id ?? 'none'}`} project={project} track={track} getAudio={() => engine.audioMap()} onMade={keepMade} />
            <LyricsPad lyrics={project.lyrics ?? ''} sections={songSections} onChange={(lyrics) => edit((p) => ({ ...p, lyrics }), 'lyrics')} />
            <Tuner fxId={vocalFx} />
            <TuneVocal key={track?.id ?? "none"} project={project} track={track} getAudio={() => engine.audioMap()} onProject={(next) => edit(() => next)} />
            <section className="bo-metal rounded-lg border p-2.5">
              <span className="bo-engrave text-sm">Session</span>
              <p className="mb-1.5 mt-0.5 text-[11px] text-zinc-500">Bring a producer in on this song, or ask for a starting idea.</p>
              <button type="button" onClick={() => setDialog('producer')} className="bo-key mb-2 h-8 w-full rounded text-xs" data-testid="booth-ask-producer">Ask producer for an idea</button>
              {project.id.startsWith('local_') ? <p className="text-[11px] text-zinc-500">Inviting collaborators opens once the song is saved.</p> : <CollabPanel projectId={project.id} />}
              <StudioKeepMenu project={project.id.startsWith('local_') ? null : { id: project.id, name: project.title, bpm: project.bpm, timeSignature: `${project.timeSignature?.[0] ?? 4}/${project.timeSignature?.[1] ?? 4}`, tracks: project.tracks.filter((t) => t.type !== 'master').map((t) => ({ id: t.id, name: t.name, kind: t.type })) }} />
            </section>
          </aside>
        </div>
      )}

      {room === 'produce' && (
        // Produce: browser, arrangement or session clips, the piano roll and devices, and the inspector.
        // FIX-music-002: on a phone the three panes take turns filling the screen, so nothing clips and nothing scrolls away.
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden sm:flex-row sm:overflow-x-auto" data-testid="studio-workspace">
          <div role="tablist" aria-label="Produce panes" className={cn('grid flex-shrink-0 grid-cols-3 border-b border-white/5 bg-[var(--bo-console)] sm:hidden', alone && pane === 'song' && 'hidden')} data-testid="studio-panes">
            {([['library', 'Library'], ['song', `Song${songTracks ? ` · ${songTracks}` : ''}`], ['track', 'Track']] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={pane === id} onClick={() => setPane(id)} className="bo-tab h-11 text-xs" data-testid={`studio-pane-${id}`}>{label}</button>
            ))}
          </div>
          <div className={cn('min-h-0 flex-1 sm:contents', pane !== 'library' && 'hidden')}>
          <BrowserPanel
            project={project}
            importing={importing}
            onAddInstrument={(id) => addPlayable(isDrumInstrument(id) ? 'drums' : 'instrument', id)}
            onPlaceItem={(item) => void placeLibraryItem(item, selTrack, playhead())}
            onPlaceStock={(id) => void placeStock(id, selTrack, playhead())}
            onPlaceEffect={async (id) => { await placeEffect(id, 'auto', playhead()); }}
            onAddPart={(id) => { const part = groovePart(id); if (part) addGrooves([part], barAt(playhead())); }}
            onAddSet={(id) => { const set = grooveSet(id); if (set) addGrooves(partsOf(set), barAt(playhead())); }}
            preview={preview}
            onPreview={(item) => void onPreview(item)}
            onImportFiles={(files) => void importFiles(files, track && trackKind(track) === 'audio' ? track.id : null, playhead())}
          />
          </div>
          <div className={cn('min-h-0 w-full min-w-0 flex-1 flex-col sm:flex sm:w-auto', pane === 'song' ? 'flex' : 'hidden')}>
            {!alone && <div className="bo-tight flex min-h-9 flex-shrink-0 items-center gap-1 overflow-x-auto sm:flex-wrap border-b border-white/5 px-2">
              {([['arrange', 'Arrange', LayoutList], ['session', 'Session', Grid3x3]] as const).map(([v, label, Icon]) => (
                <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className="bo-key flex h-6 items-center gap-1 rounded px-2 text-[11px]" data-testid={`studio-view-${v}`}>
                  <Icon className="h-3 w-3" /> {label}
                </button>
              ))}
              <span className="mx-1 h-4 w-px bg-white/10" />
              <GroovePicker swing={project.transport.swing || 0} onSwing={(swing) => edit((p) => ({ ...p, transport: { ...p.transport, swing } }), 'swing')} />
              <label className="flex items-center gap-1 text-[11px] text-zinc-500">
                <input
                  aria-label="Swing"
                  type="number"
                  min={0}
                  max={100}
                  value={Math.max(0, Math.min(100, Math.round(project.transport.swing || 0)))}
                  onChange={(e) => edit((p) => ({ ...p, transport: { ...p.transport, swing: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } }), 'swing')}
                  className="h-6 w-11 rounded bg-black/40 px-1 text-right text-[11px] text-zinc-100 outline-none"
                  title="0 is straight. 100 delays off-eighths by a triplet eighth."
                />
                Swing
              </label>
              <button type="button" onClick={() => setDialog('producer')} className="bo-key flex h-6 items-center gap-1 rounded px-2 text-[11px]" data-testid="studio-ask-producer">
                <Sparkles className="h-3 w-3" aria-hidden /> Ask producer
              </button>
              <span className="ml-auto hidden text-[10px] text-zinc-600 md:inline">Space play · R record · L loop · K click · 1 2 3 rooms · ⌘Z undo</span>
            </div>}
            {!alone && <div className="min-h-0 flex-1">{view === 'arrange' ? arrange : session}</div>}
            {phone ? alone : <EditorDock id="produce" defaultPct={40} testId="studio-dock-produce">
              <div className="flex h-7 flex-shrink-0 items-center gap-1 border-b border-white/5 px-2 pr-8">
                {tabs.map(([t, label]) => (
                  <button key={t} type="button" onClick={() => setBottom(t)} aria-pressed={bottom === t} className={cn('rounded px-2 py-0.5 text-[11px] transition-colors', bottom === t ? 'bg-white/10 text-white' : 'text-zinc-500 hover:text-zinc-300')} data-testid={`studio-tab-${t}`}>{label}</button>
                ))}
                {selTrack === MASTER_ID && <span className="ml-2 text-[10px] text-zinc-500">Master</span>}
              </div>
              <div className="min-h-0 flex-1">{bottom === 'editor' ? clipEditor : devices}</div>
            </EditorDock>}
          </div>
          <div className={cn('min-h-0 flex-1 overflow-y-auto sm:contents', pane !== 'track' && 'hidden')}>{inspector}</div>
        </div>
      )}

      {room === 'mix' && (
        // Mix: the console across the room, the selected channel's inserts below, master meters and controllers on the right.
        // On a phone the three take turns, like the Produce panes.
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden sm:flex-row" data-testid="booth-mix">
          <div role="tablist" aria-label="Mix panes" className="grid flex-shrink-0 grid-cols-3 border-b border-white/5 bg-[var(--bo-console)] sm:hidden" data-testid="studio-mix-panes">
            {([['faders', 'Faders'], ['inserts', 'Inserts'], ['master', 'Master']] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={mixPane === id} onClick={() => setMixPane(id)} className="bo-tab h-11 text-xs" data-testid={`studio-mix-pane-${id}`}>{label}</button>
            ))}
          </div>
          <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', mixPane === 'master' && 'hidden sm:flex')}>
            <div className={cn('min-h-0 flex-1 sm:min-h-[300px]', mixPane !== 'faders' && 'hidden sm:block')}>
              <MixerPanel
                size="console"
                project={project}
                selectedTrackId={selTrack}
                onSelectTrack={selectTrack}
                onTrack={onTrack}
                onMasterVolume={(db) => edit((p) => ({ ...p, masterBus: { ...p.masterBus, volume: db } }), 'master-vol')}
                onToggleMastering={() => edit((p) => ({ ...p, masteringChain: { ...p.masteringChain, enabled: !p.masteringChain.enabled } }))}
                onAutomation={(mode) => edit((p) => ({ ...p, transport: { ...p.transport, automation: mode } }))}
                onAddReturn={(kind, routeTrackId) => edit((p) => {
                  if (kind === 'group') return addGroupBus(p, routeTrackId).project;
                  const i = p.tracks.length;
                  const t = kind === 'vca'
                    ? createVca(i)
                    : createBus(i, kind === 'reverb' ? 'Reverb' : 'Delay', [
                      kind === 'reverb'
                        ? effect('reverb', 'Reverb', { decay: 2.2, preDelay: 0.02 }, 1)
                        : effect('delay', 'Delay', { time: 0.375, feedback: 0.35, tone: 5000 }, 0.35),
                    ]);
                  return { ...p, tracks: [...p.tracks, t] };
                })}
              />
            </div>
            <div className={cn('flex-1 flex-col border-t border-white/5 bg-[var(--bo-console)] sm:flex sm:h-[34%] sm:min-h-[200px] sm:flex-none', mixPane === 'inserts' ? 'flex min-h-0' : 'hidden')}>
              <div className="flex h-7 flex-shrink-0 items-center gap-2 border-b border-white/5 px-2">
                <span className="bo-engrave text-xs">Inserts</span>
                <span className="truncate text-[11px] text-zinc-400">{selTrack === MASTER_ID ? 'Master bus' : track ? track.name : 'Pick a channel'}</span>
              </div>
              <div className="min-h-0 flex-1">{devices}</div>
            </div>
          </div>
          <aside className={cn(rail, 'min-h-0 max-sm:flex-1 max-sm:overflow-y-auto', mixPane !== 'master' && 'max-sm:hidden')} aria-label="Master">
            <section className="bo-metal rounded-lg border p-2.5" data-testid="booth-master">
              <span className="bo-engrave text-sm">Master</span>
              <div className="mt-1.5 flex justify-center"><VuMeter read={() => engine.masterRmsDb()} label="Mix bus" testId="booth-master-vu" /></div>
              <MasterLoudness />
              <SpectrumAnalyzer />
              <ReferenceAB control={engine.referenceControl}>
                <MatchMaster project={project} control={engine.referenceControl} getAudio={() => engine.audioMap()} onProject={(next) => edit((p) => ({ ...p, masteringChain: next.masteringChain }))} />
              </ReferenceAB>
              <button type="button" onClick={() => setSelTrack(MASTER_ID)} aria-pressed={selTrack === MASTER_ID} className="bo-key mt-2 h-8 w-full rounded text-[11px]" data-testid="booth-edit-mastering">Edit the mastering chain</button>
            </section>
            <ScoreWorld project={project} getAudio={() => engine.audioMap()} />
            <MidiLearn
              project={project}
              selectedTrackId={selTrack}
              onTrack={(id, patch, key) => onTrack(id, patch, key)}
              onMasterVolume={(db) => edit((p) => ({ ...p, masterBus: { ...p.masterBus, volume: db } }), 'master-vol')}
            />
          </aside>
        </div>
      )}

      {anatomy && (
        <SongBreakdownPanel
          project={project}
          breakdown={anatomy.breakdown}
          name={anatomy.name}
          onEdit={edit}
          onMade={(m) => { setSelTrack(m.trackId); setSelClip(m.clipId); }}
          onLineUp={matchSong}
          onPlay={onPlay}
          onStop={onStop}
          onClose={closeAnatomy}
        />
      )}
      {dialog === 'export' && <ExportDialog project={project} getAudio={() => engine.audioMap()} onClose={() => setDialog(null)} />}
      {dialog === 'publish' && <PublishDialog project={project} getAudio={() => engine.audioMap()} onClose={() => setDialog(null)} />}
      {dialog === 'automix' && (
        <AutoMixDialog project={project} getAudio={() => engine.audioMap()} onApply={(p) => edit(() => p)} onRevert={api.undo} onClose={() => setDialog(null)} />
      )}
      {dialog === 'versions' && (
        <VersionsDialog project={project} saveNow={api.saveNow} onRestored={(p, rev) => {
          api.load(p, rev);
          setSelClip(null);
          void resolveAudio(p, studioTransport, browserLocalStore).then(({ audio }) => audio.forEach((a, id) => { if (!engine.hasAudio(id)) engine.setAudio(id, a); }));
        }} onClose={() => setDialog(null)} />
      )}
      {dialog === 'producer' && (
        <AskProducerDialog
          project={project}
          onAddTracks={(tracks, presets) => edit((p) => ({ ...p, tracks: [...p.tracks, ...tracks], synthPresets: { ...presets, ...p.synthPresets } }))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
