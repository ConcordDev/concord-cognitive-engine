/**
 * Starting points: finished short pieces and ready-made rooms for music, film,
 * voice and games, all built from the sound library.
 *
 * `build` is instant and holds the notes and the empty tracks. `sounds` are
 * the recorded effects, fetched when the session opens (`openTemplate`).
 */

import type { DAWProject, DAWTrack, EffectInstance, TrackRole } from './types';
import type { PcmAudio } from './render';
import { createProject, createTrack, createBus, effect } from './project';
import { chordsOn, lay, layOut, melodyOn, placeSounds, type LaidPart, type PlacedSound } from './sounds/arrange';
import { grooveSet } from './sounds/parts';
import type { GrooveSet } from './sounds/grooves';

export type TemplateGroup = 'music' | 'screen' | 'voice' | 'games' | 'blank';
export const TEMPLATE_GROUPS: Array<{ id: TemplateGroup; label: string }> = [
  { id: 'music', label: 'Music' },
  { id: 'screen', label: 'Film & sound design' },
  { id: 'voice', label: 'Voice' },
  { id: 'games', label: 'Games' },
  { id: 'blank', label: 'From nothing' },
];

export interface StudioTemplate {
  id: string;
  group: TemplateGroup;
  name: string;
  description: string;
  bpm: number;
  /** Something plays when you press play. */
  playable: boolean;
  /** Where a listen starts: the part worth hearing first, in bars. */
  from?: number;
  build: () => DAWProject;
  sounds?: readonly PlacedSound[];
}

const set = (id: string): GrooveSet => {
  const s = grooveSet(id);
  if (!s) throw new Error(`No style called ${id}.`);
  return s;
};

const song = (title: string, bpm: number, key: string, scale: 'major' | 'minor', bars: number, loop = false): DAWProject => {
  const p = createProject(title, bpm, key, scale);
  return {
    ...p,
    arrangement: { ...p.arrangement, lengthBars: Math.max(8, bars) },
    transport: { ...p.transport, loopEnabled: loop, loopStart: 0, loopEnd: Math.max(4, bars) * 4 },
  };
};

const finish = (p: DAWProject, parts: readonly LaidPart[], extra: (p: DAWProject) => DAWTrack[] = () => []): DAWProject => {
  const laid = layOut(p, parts);
  return { ...laid, tracks: [...laid.tracks, ...extra(laid)] };
};

/** Set the whole mix's level, with a limiter so its loudest hits never distort. */
const level = (p: DAWProject, gain: number): DAWProject => ({
  ...p,
  masterBus: { ...p.masterBus, inserts: [...p.masterBus.inserts, effect('limiter', 'Safety limiter', { ceiling: -2.5, release: 0.08, gain })] },
});

const room = (decay: number, wet: number) => effect('reverb', 'Room', { decay, preDelay: 0.01 }, wet);
const withFx = (p: DAWProject, fx: Record<string, EffectInstance[]>): DAWProject => ({ ...p, tracks: p.tracks.map((t) => (fx[t.name] ? { ...t, effectChain: [...t.effectChain, ...fx[t.name]] } : t)) });

const vocalChain = () => [
  effect('eq3', 'Vocal EQ', { highPass: 90, lowGain: -1, lowFreq: 250, midGain: -1.5, midFreq: 400, midQ: 1, highGain: 2.5, highFreq: 8000 }),
  effect('compressor', 'Vocal Comp', { threshold: -20, ratio: 3, attack: 0.005, release: 0.12, knee: 6, makeup: 3 }),
  effect('reverb', 'Plate', { decay: 1.6, preDelay: 0.02 }, 0.15),
];
/** Speech: cut the rumble, ease the S sounds, keep the level even. No echo. */
const speechChain = () => [
  effect('eq3', 'Voice EQ', { highPass: 80, lowGain: -1.5, lowFreq: 220, midGain: -1, midFreq: 450, midQ: 1, highGain: 2, highFreq: 6500 }),
  effect('deesser', 'De-esser', { freq: 6200, threshold: -28, ratio: 4, listen: 0 }),
  effect('compressor', 'Voice Comp', { threshold: -22, ratio: 3.5, attack: 0.006, release: 0.18, knee: 8, makeup: 4 }),
];
const audio = (index: number, name: string, role: TrackRole, more: Partial<DAWTrack> = {}): DAWTrack => ({ ...createTrack('audio', index, { name, role }), ...more });

/** Send tracks through one fader, turned down whenever `key` is speaking. */
function musicBedUnder(p: DAWProject, key: DAWTrack, volume: number): DAWProject {
  const bus: DAWTrack = {
    ...createBus(p.tracks.length, 'Music bed', [effect('compressor', 'Dips under the voice', { threshold: -38, ratio: 6, attack: 0.02, release: 0.6, knee: 6, makeup: 0, sidechain: key.id })]),
    busRole: 'group', role: 'other', volume,
  };
  return { ...p, tracks: [...p.tracks.map((t) => (t.type === 'midi' ? { ...t, outputTarget: bus.id } : t)), bus] };
}

// ── Music ──────────────────────────────────────────────────────────────────

/** Leans on the ninths and sevenths of the changes: Dm9, G9, Cmaj7, Fmaj7 in A minor. */
const TRUMPET: Parameters<typeof melodyOn>[2] = [
  [0, 12, 1.5, 96], [2, 11, 0.5, 88], [2.5, 10, 1.25, 92], [4.5, 9, 0.5, 86], [5, 11, 1.5, 98], [7, 8, 0.75, 86],
  [8, 9, 1.5, 96], [10, 7, 0.5, 86], [10.5, 5, 1.5, 90], [12.5, 6, 0.5, 86], [13, 8, 0.5, 92], [13.5, 10, 2, 98],
];

/** Rain, then chords, then the beat; a hook, a breath, and the hook again. 34 bars. */
function nightDrive(): DAWProject {
  const s = set('neo-soul');
  const p = finish({ ...song('Night Drive (demo)', 88, 'A', 'minor', 34), genre: 'r&b' }, [
    lay('neo-soul:drums', [[4, 16], [24, 8]], { name: 'Drums' }),
    { ...lay('neo-soul:bass', [[4, 16], [24, 8]]), name: 'Bass' },
    lay('neo-soul:keys', [[0, 34]], { name: 'Keys' }),
    lay('neo-soul:lead', [[8, 4], [16, 4], [28, 4]], { name: 'Guitar', volume: -2 }),
    { part: chordsOn(s, 'rec:warm-strings', { around: 64 }), spans: [[12, 8], [20, 12]], name: 'Strings', volume: -7 },
    { part: melodyOn(s, 'rec:muted-trumpet', TRUMPET), spans: [[12, 4], [24, 4]], name: 'Trumpet', volume: -4, pan: 0.15 },
  ], (q) => [audio(q.tracks.length, 'Vocal', 'vocal', { effectChain: vocalChain() })]);
  return withFx(p, { Keys: [room(1.8, 0.18)], Trumpet: [room(2.6, 0.28), effect('delay', 'Echo', { time: 60 / 88 / 2, feedback: 0.3, tone: 4200 }, 0.18)], Guitar: [room(1.6, 0.16)] });
}

const beatTemplate = (): DAWProject => finish(song('New Beat', 142, 'F', 'minor', 8, true), [
  lay('trap:drums', [[0, 8]], { name: 'Drums' }), lay('trap:bass', [[0, 8]], { name: '808' }), lay('trap:keys', [[0, 8]], { volume: -5 }), lay('trap:lead', [[4, 4]], { volume: -3 }),
]);

function vocalTemplate(): DAWProject {
  const p = finish(song('Vocal Session', 100, 'C', 'major', 28), [
    lay('pop:drums', [[4, 24]], { name: 'Beat' }), lay('pop:bass', [[4, 24]], { name: 'Bass' }), lay('pop:keys', [[0, 28]], { name: 'Piano' }),
  ], (q) => [
    audio(q.tracks.length, 'Lead Vocal', 'vocal', { armed: true, effectChain: vocalChain() }),
    audio(q.tracks.length + 1, 'Double', 'vocal', { effectChain: vocalChain(), pan: -0.25, volume: -6 }),
    audio(q.tracks.length + 2, 'Ad-libs', 'vocal', { effectChain: vocalChain(), pan: 0.3, volume: -8 }),
  ]);
  return { ...p, transport: { ...p.transport, metronome: false } };
}

function songwriterTemplate(): DAWProject {
  const ballad: GrooveSet = { id: 'song-idea', name: 'Song Idea', tags: [], about: '', bpm: 76, mode: 'major', chords: [[1, 'add9'], [5, 'triad'], [6, '7'], [4, 'add9']] };
  return finish(song('Song Idea', 76, 'G', 'major', 16), [
    { part: chordsOn(ballad, 'rec:grand-piano', { around: 58, hits: [[[0, 1.9, 82], [2, 1.4, 70], [3.5, 0.45, 62]]], strum: 0.012 }), spans: [[0, 16]], name: 'Piano' },
    { part: chordsOn(ballad, 'rec:warm-strings', { around: 62 }), spans: [[8, 8]], name: 'Strings', volume: -8 },
    { part: chordsOn(ballad, 'rec:cellos', { around: 45, hits: [[[0, 3.9, 74]]] }), spans: [[8, 8]], name: 'Cellos', volume: -10 },
  ], (q) => [
    audio(q.tracks.length, 'Vocal', 'vocal', { armed: true, effectChain: vocalChain() }),
    audio(q.tracks.length + 1, 'Guitar', 'guitar', { effectChain: [effect('eq3', 'Guitar EQ', { highPass: 80, lowGain: 0, midGain: 0, highGain: 1.5 })] }),
  ]);
}

function lofiTemplate(): DAWProject {
  const p = finish(song('Lo-fi Loop', 78, 'D', 'major', 8, true), [
    lay('lofi:drums', [[0, 8]], { name: 'Drums' }), lay('lofi:bass', [[0, 8]]), lay('lofi:keys', [[0, 8]], { name: 'Keys' }), lay('lofi:lead', [[4, 4]], { volume: -4 }),
  ]);
  return withFx(p, { Drums: [effect('filter', 'Tape', { type: 'lowpass', frequency: 7000, resonance: 0.7 })], Keys: [effect('chorus', 'Wobble', { rate: 0.6, depth: 0.5, delay: 0.012 }, 0.3)] });
}

/** Beat, bass, a break that climbs, and the drop. */
const clubTemplate = (): DAWProject => finish(song('Club Track', 124, 'G', 'minor', 32), [
  lay('house:drums', [[0, 16], [24, 8]], { name: 'Beat' }), lay('house:bass', [[4, 12], [24, 8]], { name: 'Bass' }), lay('house:keys', [[8, 24]], { name: 'Piano' }), lay('house:lead', [[12, 4], [24, 8]], { volume: -3 }),
  { part: chordsOn(set('house'), 'rec:strings', { around: 66 }), spans: [[16, 16]], name: 'Strings', volume: -9 },
]);

const bandTemplate = (): DAWProject => finish(song('Band Demo', 126, 'E', 'minor', 24), [
  lay('rock:drums', [[4, 20]], { name: 'Drums' }), lay('rock:bass', [[4, 20]], { name: 'Bass' }), lay('rock:keys', [[0, 24]], { name: 'Rhythm guitar', pan: -0.3 }), lay('rock:lead', [[8, 4], [16, 8]], { name: 'Lead guitar', volume: -2, pan: 0.25 }),
], (q) => [
  audio(q.tracks.length, 'Lead Vocal', 'vocal', { armed: true, effectChain: vocalChain() }),
  audio(q.tracks.length + 1, 'Harmony', 'vocal', { effectChain: vocalChain(), pan: 0.3, volume: -7 }),
]);

// ── Film and sound design ──────────────────────────────────────────────────

/** Eight bars of dread, one held breath, then the full orchestra. */
function scoreTemplate(): DAWProject {
  const low = chordsOn(set('tension'), 'rec:tremolo-strings', { around: 62, hits: [[[0, 4, 70]]] });
  const p = finish({ ...song('Film Cue', 108, 'D', 'minor', 20), genre: 'cinematic' }, [
    lay('tension:keys', [[0, 8]], { name: 'Short strings' }),
    lay('tension:bass', [[0, 8]], { name: 'Bowed bass' }),
    { part: low, spans: [[4, 4]], name: 'Tremolo', volume: -5 },
    lay('tension:lead', [[4, 4]], { name: 'Solo violin', volume: -2 }),
    lay('epic:drums', [[8, 8]], { name: 'Trailer drums' }),
    lay('epic:bass', [[8, 8]], { name: 'Cellos' }),
    lay('epic:keys', [[8, 8], [16, 2]], { name: 'Strings' }),
    lay('epic:lead', [[8, 8]], { name: 'Horns' }),
  ]);
  return withFx(p, { 'Solo violin': [room(3.2, 0.3)], Horns: [room(3, 0.25)], Strings: [room(2.8, 0.2)] });
}

/** One bar is four seconds, so the ruler reads like a cue sheet. */
function sceneTemplate(): DAWProject {
  const house = set('tension');
  const p = finish({ ...song('The House (sound design)', 60, 'C', 'minor', 12), genre: 'sound design' }, [
    { part: chordsOn(house, 'rec:dark-drone', { around: 40, hits: [[[0, 4, 84]]] }), spans: [[3, 5]], name: 'Drone', volume: -4 },
    { part: chordsOn(house, 'rec:tremolo-strings', { around: 70, hits: [[[0, 4, 96]]] }), spans: [[6, 2]], name: 'Strings', volume: -5 },
    { part: chordsOn(house, 'rec:music-box', { around: 76, arp: { order: [0, 2, 1, 2], step: 1, length: 1 } }), spans: [[8, 3]], name: 'Music box', volume: -8 },
  ]);
  return withFx(p, { Drone: [room(4, 0.3)], 'Music box': [room(5, 0.45)] });
}

// ── Voice ──────────────────────────────────────────────────────────────────

/** Two voices and a music bed that dips by itself while the host talks. */
function podcastTemplate(): DAWProject {
  const p = finish(song('Podcast Episode', 82, 'D', 'major', 24), [
    lay('lofi:drums', [[0, 24]], { name: 'Bed drums', volume: -4 }), lay('lofi:bass', [[0, 24]], { name: 'Bed bass', volume: -2 }), lay('lofi:keys', [[0, 24]], { name: 'Bed keys' }),
  ]);
  const host = audio(p.tracks.length, 'Host', 'vocal', { armed: true, effectChain: speechChain() });
  const guest = audio(p.tracks.length + 1, 'Guest', 'vocal', { effectChain: speechChain() });
  const q = musicBedUnder({ ...p, tracks: [...p.tracks, host, guest] }, host, -10);
  return { ...q, transport: { ...q.transport, metronome: false } };
}

function storyTemplate(): DAWProject {
  const tale: GrooveSet = { id: 'story', name: 'Story', tags: [], about: '', bpm: 70, mode: 'minor', chords: [[1, 'add9'], [6, 'triad'], [3, 'add9'], [7, 'sus4']] };
  const p = finish(song('Story & Narration', 70, 'E', 'minor', 24), [
    { part: chordsOn(tale, 'rec:felt-piano', { around: 62, arp: { order: [0, 1, 2, 1], step: 1, length: 1.6 } }), spans: [[0, 24]], name: 'Felt piano' },
    { part: chordsOn(tale, 'rec:glass-choir', { around: 66, hits: [[[0, 4, 60]]] }), spans: [[4, 20]], name: 'Glass', volume: -8 },
  ]);
  const voice = audio(p.tracks.length, 'Narrator', 'vocal', { armed: true, effectChain: speechChain() });
  const q = musicBedUnder({ ...p, tracks: [...p.tracks, voice] }, voice, -8);
  return { ...q, transport: { ...q.transport, metronome: false } };
}

// ── Games ──────────────────────────────────────────────────────────────────

const gameTemplate = (): DAWProject => finish({ ...song('Level One', 96, 'C', 'major', 8, true), genre: 'game' }, [
  lay('toy-box:drums', [[0, 8]], { name: 'Shakers' }), lay('toy-box:bass', [[0, 8]], { name: 'Bass' }), lay('toy-box:keys', [[0, 8]], { name: 'Kalimba' }), lay('toy-box:lead', [[0, 8]], { name: 'Tune' }),
]);

export const STUDIO_TEMPLATES: StudioTemplate[] = [
  {
    id: 'demo', group: 'music', name: 'Demo song: Night Drive', description: 'Rain, soft keys, a live kit and a muted trumpet. Press play, then pull it apart.', bpm: 88, playable: true, from: 8, build: () => level(nightDrive(), 1),
    sounds: [
      { id: 'rain-window', track: 'Street', bar: 0, bars: 12, gain: -9, fadeIn: 2, fadeOut: 12 },
      { id: 'car-pass-1', track: 'Cars', bar: 3, lead: 6.6, gain: -12 },
      { id: 'vinyl-1', track: 'Vinyl', bar: 0, bars: 34, gain: -14, fadeIn: 2, fadeOut: 6 },
      { id: 'reverse-cymbal', track: 'Swells', bar: 4, lead: 2, gain: -10 },
      { id: 'reverse-cymbal', track: 'Swells', bar: 12, lead: 2, gain: -9 },
      { id: 'chimes-down', track: 'Swells', bar: 20, gain: -12 },
      { id: 'swell-cymbal-mid', track: 'Swells', bar: 24, lead: 3.5, gain: -10 },
      { id: 'rain-window', track: 'Street', bar: 28, bars: 7, gain: -10, fadeIn: 8, fadeOut: 8 },
    ],
  },
  { id: 'beat', group: 'music', name: 'Beat', description: 'Trap drums, a sliding 808, a music box and a flute, looping. Start cooking.', bpm: 142, playable: true, from: 4, build: () => level(beatTemplate(), 0) },
  { id: 'vocal', group: 'music', name: 'Vocal recording', description: 'A pop bed with three vocal tracks ready to record. The lead is armed.', bpm: 100, playable: true, from: 4, build: () => level(vocalTemplate(), -3) },
  { id: 'songwriter', group: 'music', name: 'Songwriter', description: 'Grand piano and strings, with a vocal and a guitar track waiting.', bpm: 76, playable: true, from: 8, build: () => level(songwriterTemplate(), 6) },
  {
    id: 'lofi', group: 'music', name: 'Lo-fi loop', description: 'Dusty drums, wobbly keys, vinyl crackle and rain on a window.', bpm: 78, playable: true, build: () => level(lofiTemplate(), 3),
    sounds: [{ id: 'vinyl-2', track: 'Vinyl', bar: 0, bars: 8, gain: -13 }, { id: 'rain-light', track: 'Rain', bar: 0, bars: 8, gain: -13 }],
  },
  {
    id: 'club', group: 'music', name: 'Club track', description: 'Build, break and drop, with the risers already in place.', bpm: 124, playable: true, from: 20, build: () => level(clubTemplate(), -1),
    sounds: [
      { id: 'reverse-cymbal', track: 'Build', bar: 8, lead: 2, gain: -9 },
      { id: 'fx-fall-4', track: 'Build', bar: 16, gain: -12 },
      { id: 'fx-riser-pulse-8', track: 'Build', bar: 24, lead: 8, gain: -11 },
      { id: 'fx-sub-drop', track: 'Drop', bar: 24, gain: -8 },
      { id: 'bowed-cymbal-1', track: 'Drop', bar: 24, gain: -14 },
    ],
  },
  { id: 'band', group: 'music', name: 'Band demo', description: 'Loud guitars and a big room kit, with vocal tracks to sing over.', bpm: 126, playable: true, from: 8, build: () => level(bandTemplate(), -2) },
  {
    id: 'score', group: 'screen', name: 'Film cue', description: 'Eight bars of dread, one held breath, then the full orchestra.', bpm: 108, playable: true, from: 4, build: () => level(scoreTemplate(), -1),
    sounds: [
      { id: 'bowed-cymbal-2', track: 'Swells', bar: 0, gain: -12 },
      { id: 'swell-dark-long', track: 'Swells', bar: 8, lead: 6.5, gain: -6 },
      { id: 'fx-boom', track: 'Hits', bar: 8, gain: -7 },
      { id: 'gong-1', track: 'Hits', bar: 16, gain: -10 },
    ],
  },
  {
    id: 'scene', group: 'screen', name: 'Scene: The House', description: 'A 45-second horror scene in sound alone. Every footstep and door is yours to move.', bpm: 60, playable: true, build: () => level(sceneTemplate(), 1),
    sounds: [
      { id: 'wind-howl', track: 'Weather', bar: 0, bars: 11, gain: -9, fadeIn: 3, fadeOut: 6 },
      { id: 'steps-gravel-1', track: 'Footsteps', bar: 0, beat: 1, gain: -4 },
      { id: 'thunder-distant-1', track: 'Thunder', bar: 2, lead: 10.2, gain: -8 },
      { id: 'door-creak-1', track: 'Doors', bar: 2, beat: 1.5, gain: -4 },
      { id: 'clock-1', track: 'Room', bar: 2, beat: 2, bars: 4, gain: -12, fadeIn: 2, fadeOut: 3 },
      { id: 'door-close-1', track: 'Doors', bar: 2, beat: 3.2, gain: -4 },
      { id: 'steps-wood-1', track: 'Footsteps', bar: 3, beat: 0.5, gain: -4 },
      { id: 'wood-creak', track: 'Creaks', bar: 6, lead: 4.6, gain: -4 },
      { id: 'breath-1', track: 'Voice', bar: 6, beat: 1, gain: -4 },
      { id: 'steps-stairs-1', track: 'Footsteps', bar: 6, beat: 2, gain: -4 },
      { id: 'thunder-close', track: 'Thunder', bar: 7, beat: 2, lead: 7.4, gain: -5, fadeOut: 2 },
      { id: 'monster-1', track: 'Voice', bar: 7, beat: 3, lead: 3.5, gain: -7 },
      { id: 'door-slam-2', track: 'Doors', bar: 8, gain: -1 },
      { id: 'fx-boom', track: 'Hits', bar: 8, gain: -5 },
      { id: 'glass-break-1', track: 'Creaks', bar: 8, beat: 0.6, gain: -8 },
    ],
  },
  {
    id: 'podcast', group: 'voice', name: 'Podcast', description: 'Host and guest tracks, already cleaned up, over music that dips when the host talks.', bpm: 82, playable: true, build: () => level(podcastTemplate(), 5),
    sounds: [{ id: 'swell-cymbal-short', track: 'Stings', bar: 4, lead: 1.2, gain: -12 }],
  },
  {
    id: 'story', group: 'voice', name: 'Story & narration', description: 'A narrator track by the fire, with a felt piano that steps back for the voice.', bpm: 70, playable: true, build: () => level(storyTemplate(), 4),
    sounds: [{ id: 'fireplace', track: 'Fire', bar: 0, bars: 24, gain: -14, fadeIn: 4, fadeOut: 8 }],
  },
  {
    id: 'game', group: 'games', name: 'Game level', description: 'A looping toy-box theme, a forest behind it, and coins, jumps and hits to use.', bpm: 96, playable: true, build: () => level(gameTemplate(), 4),
    sounds: [
      { id: 'forest-birds', track: 'Forest', bar: 0, bars: 8, gain: -14 },
      { id: 'game-coin', track: 'Game sounds', bar: 1, gain: -8 },
      { id: 'game-jump', track: 'Game sounds', bar: 2, beat: 2, gain: -8 },
      { id: 'game-power-up', track: 'Game sounds', bar: 3, beat: 2, gain: -9 },
      { id: 'game-hurt', track: 'Game sounds', bar: 5, beat: 1, gain: -8 },
      { id: 'game-unlock', track: 'Game sounds', bar: 7, gain: -9 },
    ],
  },
  { id: 'empty', group: 'blank', name: 'Empty project', description: 'Nothing but a blank timeline and the whole sound library.', bpm: 120, playable: false, build: () => createProject('Untitled Song', 120, 'C', 'minor') },
];

const find = (id: string) => STUDIO_TEMPLATES.find((x) => x.id === id) || STUDIO_TEMPLATES[STUDIO_TEMPLATES.length - 1];

/** The session's notes and tracks, without its recorded effects. */
export const buildTemplate = (id: string): DAWProject => find(id).build();

/** The whole session: notes, effects, and the audio its effects play. `missing` names any that didn't load. */
export async function openTemplate(id: string, sampleRate: number, load: (effectId: string) => Promise<PcmAudio>): Promise<{ project: DAWProject; audio: Map<string, PcmAudio>; missing: string[] }> {
  const t = find(id);
  return placeSounds(t.build(), t.sounds || [], sampleRate, load);
}
