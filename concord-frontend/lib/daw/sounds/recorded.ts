/**
 * The recorded instruments and drum kits a Studio track can play.
 *
 * An instrument is one or more layers of recorded notes (a "bank") plus how to
 * play them: how fast it speaks, how it lets go, how bright, how driven. One
 * set of recordings can make several instruments; a felt piano is the grand's
 * softest notes, close and dark.
 *
 * Ids: 'rec:<id>' for instruments, 'drums:kit-<id>' for kits, so everything that
 * already treats 'drums:' tracks as drums works with recorded kits too.
 */

import BANKS from './banks.json';

export interface BankInfo {
  id: string;
  kind: 'ring' | 'hold' | 'short' | 'kit';
  player: string;
  source: string;
  from?: string;
  notes: number;
  lo?: number;
  hi?: number;
  layers?: number;
  pieces?: Array<{ name: string; gm: number[] }>;
  bytes: number;
  rev: string;
}

export const BANK_INFO = BANKS as unknown as Record<string, BankInfo>;

export interface RecordedLayer {
  bank: string;
  /** dB */
  gain?: number;
  /** Fine tuning, cents. Two copies a few cents apart sound wide. */
  cents?: number;
  /** Semitones added to every note (12 is an octave up). */
  semis?: number;
  /** -1..1 */
  pan?: number;
  /** This layer only answers notes in lo..hi. */
  lo?: number;
  hi?: number;
  /** Always use the softest (0) or another recorded strength, whatever the velocity. */
  strength?: number;
}

export interface RecordedVoice {
  /** Seconds to fade in. Recordings carry their own attack, so this is mostly for pads. */
  attack?: number;
  /** Seconds to let go after the note ends. */
  release?: number;
  /** The note rings to its natural end, as a bell or harp does. */
  ringsOut?: boolean;
  /** Skip this much of the start, to lose the strike. */
  skip?: number;
  /** Highest frequency let through, Hz. Left out, nothing is cut. */
  tone?: number;
  /** Octaves the tone closes on the softest notes. */
  softer?: number;
  /** 0..1 saturation. */
  drive?: number;
  /** Speaker-style low cut, Hz. */
  lowCut?: number;
  /** dB after the drive stage, which makes quiet notes loud. */
  out?: number;
}

export type SoundFamily = 'keys' | 'mallets' | 'guitars' | 'basses' | 'strings' | 'brass' | 'winds' | 'world' | 'atmos';

export const FAMILIES: Array<{ id: SoundFamily; label: string }> = [
  { id: 'keys', label: 'Keys' },
  { id: 'mallets', label: 'Bells & mallets' },
  { id: 'guitars', label: 'Guitars & harp' },
  { id: 'basses', label: 'Basses' },
  { id: 'strings', label: 'Strings' },
  { id: 'brass', label: 'Brass' },
  { id: 'winds', label: 'Winds' },
  { id: 'world', label: 'Around the world' },
  { id: 'atmos', label: 'Atmosphere' },
];

export interface RecordedInstrument {
  id: string;
  name: string;
  family: SoundFamily;
  /** One plain line on what it is good for. */
  about: string;
  tags: string[];
  layers: RecordedLayer[];
  voice: RecordedVoice;
  /** dB trim so instruments sit at a similar level. */
  gain?: number;
  /** Middle of its comfortable range: where the audition phrase plays. */
  home?: number;
}

const one = (bank: string, extra: Partial<RecordedLayer> = {}): RecordedLayer[] => [{ bank, ...extra }];
/** Two copies slightly out of tune with each other, spread left and right. */
const wide = (bank: string, cents: number, extra: Partial<RecordedLayer> = {}): RecordedLayer[] => [
  { bank, cents: -cents, pan: -0.55, gain: -3, ...extra },
  { bank, cents, pan: 0.55, gain: -3, ...extra },
];
/** The string section across its whole range, each player group where it sounds best. */
const section = (violins: string, violas: string | null, cellos: string, low: string | null, extra: Partial<RecordedLayer> = {}): RecordedLayer[] => [
  ...(low ? [{ bank: low, lo: 0, hi: 40, ...extra }] : []),
  { bank: cellos, lo: low ? 41 : 0, hi: violas ? 54 : 57, pan: 0.2, ...extra },
  ...(violas ? [{ bank: violas, lo: 55, hi: 62, pan: 0.05, ...extra }] : []),
  { bank: violins, lo: violas ? 63 : 58, hi: 127, pan: -0.2, ...extra },
];

export const RECORDED: RecordedInstrument[] = [
  // Keys
  { id: 'grand-piano', name: 'Grand Piano', family: 'keys', about: 'A Steinway B up close. Ballads, pop, jazz, film.', tags: ['piano', 'acoustic', 'ballad', 'classical'], layers: one('steinway'), voice: { release: 0.28 }, home: 60 },
  { id: 'felt-piano', name: 'Felt Piano', family: 'keys', about: 'The same grand played as softly as it goes. Quiet, close, dark.', tags: ['piano', 'soft', 'film', 'lo-fi', 'sad'], layers: one('steinway', { strength: 0 }), voice: { attack: 0.006, release: 0.45, tone: 2100, softer: 1 }, gain: 3, home: 60 },
  { id: 'upright-piano', name: 'Upright Piano', family: 'keys', about: 'A Knight upright with a bit of living room in it.', tags: ['piano', 'indie', 'folk', 'acoustic'], layers: one('upright'), voice: { release: 0.25 }, home: 60 },
  { id: 'bar-piano', name: 'Bar Room Piano', family: 'keys', about: 'Two strings out of tune with each other. Ragtime, blues, saloon.', tags: ['piano', 'honky tonk', 'blues', 'ragtime'], layers: wide('upright', 11), voice: { release: 0.2 }, home: 62 },
  { id: 'lofi-keys', name: 'Lo-fi Piano', family: 'keys', about: 'Upright through a tired tape machine.', tags: ['piano', 'lo-fi', 'hip hop', 'chill'], layers: wide('upright', 5), voice: { release: 0.3, tone: 2600, softer: 0.6, drive: 0.18, lowCut: 90, out: -13 }, gain: 1, home: 60 },
  { id: 'fm-piano', name: 'FM Electric Piano', family: 'keys', about: 'The glassy electric piano of 80s ballads, from a real Yamaha TX81Z.', tags: ['electric piano', '80s', 'rnb', 'ballad'], layers: one('fm-piano'), voice: { release: 0.3 }, home: 62 },
  { id: 'dream-keys', name: 'Dream Keys', family: 'keys', about: 'Electric piano with the strike taken off, spread wide.', tags: ['electric piano', 'pad', 'neo soul', 'chill'], layers: wide('fm-piano', 7), voice: { attack: 0.05, skip: 0.04, release: 0.7, tone: 4200, softer: 0.8 }, home: 62 },
  { id: 'harpsichord', name: 'Harpsichord', family: 'keys', about: 'A French double harpsichord. Baroque lines, dark pop hooks.', tags: ['baroque', 'classical', 'trap'], layers: one('harpsichord'), voice: { release: 0.12 }, home: 62 },
  { id: 'church-organ', name: 'Church Organ', family: 'keys', about: 'Pipes at full power in a big room.', tags: ['organ', 'gospel', 'horror', 'cinematic'], layers: one('organ-full'), voice: { attack: 0.02, release: 0.35 }, home: 55 },
  { id: 'chapel-organ', name: 'Chapel Organ', family: 'keys', about: 'The quiet stops only. Warm chords under a voice.', tags: ['organ', 'gospel', 'soft'], layers: one('organ-soft'), voice: { attack: 0.03, release: 0.4 }, home: 60 },
  // Bells and mallets
  { id: 'marimba', name: 'Marimba', family: 'mallets', about: 'Warm wooden bars. Afro, pop plucks, playful scores.', tags: ['wood', 'afrobeats', 'pop', 'percussion'], layers: one('marimba'), voice: { ringsOut: true }, home: 60 },
  { id: 'vibraphone', name: 'Vibraphone', family: 'mallets', about: 'Soft mallets on metal bars. Jazz clubs and late nights.', tags: ['jazz', 'metal', 'chill'], layers: one('vibraphone'), voice: { release: 0.6 }, home: 67 },
  { id: 'xylophone', name: 'Xylophone', family: 'mallets', about: 'Bright, dry and quick. Cartoons and orchestral sparkle.', tags: ['wood', 'orchestral', 'bright'], layers: one('xylophone'), voice: { ringsOut: true }, home: 79 },
  { id: 'glockenspiel', name: 'Glockenspiel', family: 'mallets', about: 'Tiny steel bars that cut through anything.', tags: ['bells', 'orchestral', 'bright', 'christmas'], layers: one('glockenspiel'), voice: { ringsOut: true }, home: 84 },
  { id: 'music-box', name: 'Music Box', family: 'mallets', about: 'Glockenspiel and thumb piano together, small and slightly off.', tags: ['bells', 'lullaby', 'horror', 'toy'], layers: [{ bank: 'glockenspiel', strength: 0, gain: -2, cents: 4 }, { bank: 'kalimba', gain: -6, cents: -5 }], voice: { ringsOut: true, tone: 7000, lowCut: 260 }, gain: 2, home: 79 },
  { id: 'tubular-bells', name: 'Tubular Bells', family: 'mallets', about: 'Church-bell tubes. Midnight, weddings, dread.', tags: ['bells', 'horror', 'cinematic', 'orchestral'], layers: one('tubular-bells'), voice: { ringsOut: true }, home: 65 },
  { id: 'hand-chimes', name: 'Hand Chimes', family: 'mallets', about: 'Pure round tones, gentler than bells.', tags: ['bells', 'soft', 'pure'], layers: one('hand-chimes'), voice: { release: 1.2 }, home: 72 },
  // Guitars and harp
  { id: 'archtop', name: 'Acoustic Archtop', family: 'guitars', about: 'A hollow guitar heard by a microphone.', tags: ['guitar', 'acoustic', 'folk', 'jazz'], layers: one('archtop-mic'), voice: { release: 0.16 }, home: 55 },
  { id: 'jazz-guitar', name: 'Jazz Guitar', family: 'guitars', about: 'The same guitar through its pickup, tone rolled back.', tags: ['guitar', 'jazz', 'lo-fi', 'neo soul'], layers: one('archtop-pickup'), voice: { release: 0.16, tone: 2600, softer: 0.5 }, gain: 1, home: 57 },
  { id: 'clean-guitar', name: 'Clean Electric', family: 'guitars', about: 'Solid-body electric, straight in. Funk, indie, R&B.', tags: ['guitar', 'electric', 'funk', 'indie'], layers: one('electric-guitar'), voice: { release: 0.12, tone: 6500, lowCut: 90 }, home: 57 },
  { id: 'crunch-guitar', name: 'Crunch Guitar', family: 'guitars', about: 'The electric pushed until it growls.', tags: ['guitar', 'rock', 'distorted'], layers: one('electric-guitar'), voice: { release: 0.1, tone: 4300, drive: 0.72, lowCut: 110, out: -10 }, gain: -4, home: 52 },
  { id: 'harp', name: 'Concert Harp', family: 'guitars', about: 'Glissandos, dreams and endings.', tags: ['harp', 'orchestral', 'film', 'soft'], layers: one('harp'), voice: { ringsOut: true }, home: 64 },
  // Basses
  { id: 'finger-bass', name: 'Finger Bass', family: 'basses', about: 'Electric bass with new strings. Rock, pop, funk.', tags: ['bass', 'electric', 'rock', 'funk'], layers: one('jazz-bass'), voice: { release: 0.09 }, gain: 5, home: 38 },
  { id: 'flat-bass', name: 'Flatwound Bass', family: 'basses', about: 'Dark, round and short. Motown, reggae, boom bap.', tags: ['bass', 'electric', 'soul', 'reggae', 'hip hop'], layers: one('black-bass'), voice: { release: 0.08, tone: 1500, softer: 0.4 }, gain: 4, home: 38 },
  { id: 'fuzz-bass', name: 'Fuzz Bass', family: 'basses', about: 'Electric bass through a fuzz pedal.', tags: ['bass', 'distorted', 'rock', 'psychedelic'], layers: one('jazz-bass'), voice: { release: 0.07, tone: 2600, drive: 0.85, out: -9 }, gain: -1, home: 38 },
  { id: 'upright-bass', name: 'Upright Bass', family: 'basses', about: 'A double bass plucked by hand. Jazz, lo-fi, film.', tags: ['bass', 'acoustic', 'jazz', 'lo-fi'], layers: one('upright-bass'), voice: { release: 0.12 }, gain: 4, home: 38 },
  // Strings
  { id: 'strings', name: 'Full Strings', family: 'strings', about: 'Basses to violins across the keyboard. Hold a chord.', tags: ['orchestra', 'film', 'epic', 'ballad'], layers: section('violins', 'violas', 'cellos', 'contrabass'), voice: { attack: 0.05, release: 0.4 }, home: 60 },
  { id: 'warm-strings', name: 'Warm Strings', family: 'strings', about: 'The section playing quietly, with a slow swell.', tags: ['orchestra', 'pad', 'soft', 'soul'], layers: section('violins', 'violas', 'cellos', 'contrabass', { strength: 0 }), voice: { attack: 0.38, release: 0.9, tone: 3200, softer: 0.5 }, gain: 2, home: 60 },
  { id: 'short-strings', name: 'Short Strings', family: 'strings', about: 'Quick bows for rhythm and tension.', tags: ['orchestra', 'staccato', 'action', 'trap'], layers: section('violins-short', null, 'cellos-short', null), voice: { release: 0.25 }, home: 62 },
  { id: 'plucked-strings', name: 'Plucked Strings', family: 'strings', about: 'The section with fingers instead of bows.', tags: ['orchestra', 'pizzicato', 'playful', 'mystery'], layers: section('violins-plucked', null, 'cellos-plucked', null), voice: { ringsOut: true }, home: 64 },
  { id: 'tremolo-strings', name: 'Tremolo Strings', family: 'strings', about: 'Shivering bows. Something is about to happen.', tags: ['orchestra', 'tension', 'horror', 'film'], layers: section('violins-tremolo', null, 'cellos-tremolo', null), voice: { attack: 0.06, release: 0.35 }, home: 60 },
  { id: 'violins', name: 'Violins', family: 'strings', about: 'The violin section on its own.', tags: ['orchestra', 'violin', 'melody'], layers: one('violins'), voice: { attack: 0.03, release: 0.32 }, home: 74 },
  { id: 'solo-violin', name: 'Solo Violin', family: 'strings', about: 'One player, with vibrato.', tags: ['violin', 'solo', 'sad', 'folk'], layers: one('solo-violin'), voice: { attack: 0.02, release: 0.22 }, home: 74 },
  { id: 'violas', name: 'Violas', family: 'strings', about: 'The dark middle of the orchestra.', tags: ['orchestra', 'viola', 'warm'], layers: one('violas'), voice: { attack: 0.03, release: 0.32 }, home: 62 },
  { id: 'cellos', name: 'Cellos', family: 'strings', about: 'Big low melodies.', tags: ['orchestra', 'cello', 'epic', 'sad'], layers: one('cellos'), voice: { attack: 0.03, release: 0.35 }, home: 50 },
  { id: 'contrabass', name: 'Bowed Bass', family: 'strings', about: 'The floor under everything.', tags: ['orchestra', 'low', 'dark', 'drone'], layers: one('contrabass'), voice: { attack: 0.04, release: 0.35 }, home: 38 },
  // Brass
  { id: 'brass', name: 'Brass Section', family: 'brass', about: 'Tuba, trombone, horn and trumpet stacked in range.', tags: ['orchestra', 'epic', 'fanfare', 'film'], layers: [{ bank: 'tuba', lo: 0, hi: 40 }, { bank: 'trombone', lo: 41, hi: 54, pan: 0.2 }, { bank: 'horn', lo: 48, hi: 64, pan: -0.2, gain: -3 }, { bank: 'trumpet', lo: 58, hi: 127, pan: 0.1, gain: -1 }], voice: { attack: 0.015, release: 0.25 }, home: 55 },
  { id: 'brass-stabs', name: 'Brass Stabs', family: 'brass', about: 'Short hits for hooks and drops.', tags: ['stab', 'hip hop', 'action', 'funk'], layers: [{ bank: 'tuba-short', lo: 0, hi: 40 }, { bank: 'trombone-short', lo: 41, hi: 60, pan: 0.2 }, { bank: 'horn-short', lo: 50, hi: 64, pan: -0.2, gain: -3 }, { bank: 'trumpet-short', lo: 58, hi: 127, pan: 0.1 }], voice: { release: 0.2 }, home: 58 },
  { id: 'trumpet', name: 'Trumpet', family: 'brass', about: 'Open trumpet with vibrato.', tags: ['solo', 'jazz', 'latin', 'fanfare'], layers: one('trumpet'), voice: { attack: 0.01, release: 0.16 }, home: 67 },
  { id: 'muted-trumpet', name: 'Muted Trumpet', family: 'brass', about: 'Harmon mute. A streetlight and a wet street.', tags: ['jazz', 'noir', 'lo-fi', 'solo'], layers: one('trumpet-muted'), voice: { attack: 0.01, release: 0.16 }, home: 67 },
  { id: 'french-horn', name: 'French Horn', family: 'brass', about: 'Noble and round. Heroes and landscapes.', tags: ['orchestra', 'epic', 'film', 'solo'], layers: one('horn'), voice: { attack: 0.02, release: 0.25 }, home: 55 },
  { id: 'trombone', name: 'Trombone', family: 'brass', about: 'Weight in the middle of the band.', tags: ['orchestra', 'jazz', 'latin'], layers: one('trombone'), voice: { attack: 0.015, release: 0.2 }, home: 50 },
  { id: 'tuba', name: 'Tuba', family: 'brass', about: 'Brass bass lines.', tags: ['orchestra', 'low', 'new orleans'], layers: one('tuba'), voice: { attack: 0.015, release: 0.2 }, home: 40 },
  // Winds
  { id: 'flute', name: 'Flute', family: 'winds', about: 'Breathy and clear, with vibrato.', tags: ['solo', 'trap', 'orchestral', 'soft'], layers: one('flute'), voice: { attack: 0.015, release: 0.18, softer: 0.8, tone: 14000 }, home: 74 },
  { id: 'clarinet', name: 'Clarinet', family: 'winds', about: 'Woody low notes, smooth high ones.', tags: ['solo', 'jazz', 'orchestral', 'klezmer'], layers: one('clarinet'), voice: { attack: 0.012, release: 0.16 }, home: 65 },
  { id: 'oboe', name: 'Oboe', family: 'winds', about: 'The lonely one.', tags: ['solo', 'sad', 'orchestral', 'film'], layers: one('oboe'), voice: { attack: 0.012, release: 0.16 }, home: 70 },
  { id: 'bassoon', name: 'Bassoon', family: 'winds', about: 'Low reeds, serious or funny.', tags: ['solo', 'orchestral', 'comedy', 'low'], layers: one('bassoon'), voice: { attack: 0.012, release: 0.16 }, home: 50 },
  { id: 'alto-sax', name: 'Alto Sax', family: 'winds', about: 'Hooks and solos.', tags: ['sax', 'solo', 'jazz', 'soul', '80s'], layers: one('alto-sax'), voice: { attack: 0.01, release: 0.14 }, home: 65 },
  { id: 'tenor-sax', name: 'Tenor Sax', family: 'winds', about: 'Thicker and lower, with vibrato.', tags: ['sax', 'solo', 'jazz', 'rnb'], layers: one('tenor-sax'), voice: { attack: 0.01, release: 0.16 }, home: 60 },
  { id: 'recorder', name: 'Recorder', family: 'winds', about: 'Old wood. Fantasy towns and folk tunes.', tags: ['medieval', 'fantasy', 'folk', 'game'], layers: one('recorder'), voice: { attack: 0.01, release: 0.14, softer: 0.6, tone: 12000 }, home: 72 },
  { id: 'harmonica', name: 'Harmonica', family: 'winds', about: 'Porch, train, desert.', tags: ['blues', 'country', 'western', 'folk'], layers: one('harmonica'), voice: { attack: 0.01, release: 0.12, softer: 0.6, tone: 12000 }, home: 67 },
  // Around the world
  { id: 'kalimba', name: 'Kalimba', family: 'world', about: 'Thumb piano from Tanzania.', tags: ['africa', 'lo-fi', 'pluck', 'chill'], layers: one('kalimba'), voice: { ringsOut: true, softer: 0.8, tone: 12000 }, home: 65 },
  { id: 'mbira', name: 'Mbira', family: 'world', about: 'Metal tongues with a gentle buzz, from Kenya.', tags: ['africa', 'pluck', 'buzz'], layers: one('mbira'), voice: { ringsOut: true, softer: 0.8, tone: 12000 }, home: 67 },
  { id: 'balafon', name: 'Balafon', family: 'world', about: 'West African wooden bars over gourds.', tags: ['africa', 'wood', 'afrobeats'], layers: one('balafon'), voice: { ringsOut: true }, home: 72 },
  { id: 'dan-tranh', name: 'Dan Tranh', family: 'world', about: 'Vietnamese zither, bent after the pluck.', tags: ['asia', 'zither', 'pluck', 'film'], layers: one('dan-tranh'), voice: { ringsOut: true }, home: 64 },
  { id: 'strumstick', name: 'Strumstick', family: 'world', about: 'Three strings, all front porch.', tags: ['folk', 'country', 'banjo', 'pluck'], layers: one('strumstick'), voice: { release: 0.25 }, home: 62 },
  { id: 'ocarina', name: 'Ocarina', family: 'world', about: 'Clay flute. Forests and save points.', tags: ['fantasy', 'game', 'folk', 'flute'], layers: one('ocarina'), voice: { attack: 0.015, release: 0.18, softer: 0.6, tone: 12000 }, home: 76 },
  // Atmosphere
  { id: 'wine-glasses', name: 'Wine Glasses', family: 'atmos', about: 'Wet fingers on crystal.', tags: ['drone', 'ghost', 'horror', 'pure'], layers: one('glasses'), voice: { attack: 0.18, release: 1.1 }, home: 76 },
  { id: 'bowed-vibes', name: 'Bowed Vibes', family: 'atmos', about: 'A violin bow drawn up a vibraphone bar.', tags: ['drone', 'ambient', 'shimmer'], layers: one('vibes-bowed'), voice: { attack: 0.12, release: 1.4 }, home: 69 },
  { id: 'glass-choir', name: 'Glass Choir', family: 'atmos', about: 'Glasses, bowed metal and quiet violins in one breath.', tags: ['pad', 'ambient', 'ghost', 'space'], layers: [...wide('vibes-bowed', 6), { bank: 'glasses', gain: -8, semis: 12 }, { bank: 'violins', strength: 0, gain: -9, lo: 55 }], voice: { attack: 0.7, release: 2, tone: 6000 }, home: 67 },
  { id: 'frozen-piano', name: 'Frozen Piano', family: 'atmos', about: 'Grand piano with every strike removed. Only the ring is left.', tags: ['pad', 'ambient', 'piano', 'film'], layers: wide('steinway', 6, { strength: 1 }), voice: { attack: 0.55, skip: 0.22, release: 1.6, tone: 5200 }, gain: 4, home: 62 },
  { id: 'dark-drone', name: 'Dark Drone', family: 'atmos', about: 'Bowed bass and cellos an octave down, filtered.', tags: ['drone', 'horror', 'cinematic', 'low'], layers: [...wide('contrabass', 9), { bank: 'cellos', semis: -12, gain: -5 }], voice: { attack: 1.1, release: 2.2, tone: 1100 }, gain: 3, home: 38 },
  { id: 'cathedral', name: 'Cathedral Pad', family: 'atmos', about: 'Soft organ pipes behind slow strings.', tags: ['pad', 'gospel', 'ambient', 'epic'], layers: [...wide('organ-soft', 4), { bank: 'violas', strength: 0, gain: -6, lo: 48 }], voice: { attack: 0.6, release: 1.8, tone: 4200 }, home: 60 },
];

export interface RecordedKit {
  id: string;
  name: string;
  bank: string;
  about: string;
  tags: string[];
  gain?: number;
}

export const RECORDED_KITS: RecordedKit[] = [
  { id: 'drums:kit-rock', name: 'Big Room Kit', bank: 'kit-rock', about: 'A 24-inch kick and open cymbals in a room. Rock, pop, country.', tags: ['rock', 'pop', 'country', 'acoustic'] },
  { id: 'drums:kit-tight', name: 'Tight Kit', bank: 'kit-tight', about: 'Small dry kit, close microphones. Funk, indie, boom bap.', tags: ['funk', 'indie', 'hip hop', 'dry', 'acoustic'] },
  { id: 'drums:kit-jazz', name: 'Jazz Kit', bank: 'kit-jazz', about: 'Four-piece kit with a singing ride.', tags: ['jazz', 'brush', 'swing', 'acoustic'] },
  { id: 'drums:kit-dusty', name: 'Dusty Kit', bank: 'kit-dusty', about: 'An old kit through one old microphone. Instant crate-dug break.', tags: ['lo-fi', 'boom bap', 'soul', 'vintage'] },
  { id: 'drums:kit-hands', name: 'Hands & Shakers', bank: 'kit-hands', about: 'Bongos, congas, cajon, shakers, bells and claps.', tags: ['latin', 'afrobeats', 'percussion', 'house', 'folk'] },
  { id: 'drums:kit-cinematic', name: 'Trailer Drums', bank: 'kit-cinematic', about: 'Giant drums, orchestral bass drum, gong, anvil and clash cymbals.', tags: ['cinematic', 'epic', 'film', 'orchestral', 'game'] },
];

const BY_ID = new Map(RECORDED.map((r) => [`rec:${r.id}`, r]));
const KIT_BY_ID = new Map(RECORDED_KITS.map((k) => [k.id, k]));

export function recordedInstrument(instrumentId: string | null | undefined): RecordedInstrument | undefined {
  return instrumentId ? BY_ID.get(instrumentId) : undefined;
}

export function recordedKit(instrumentId: string | null | undefined): RecordedKit | undefined {
  return instrumentId ? KIT_BY_ID.get(instrumentId) : undefined;
}

export function isRecorded(instrumentId: string | null | undefined): boolean {
  return !!recordedInstrument(instrumentId) || !!recordedKit(instrumentId);
}

/** The lowest and highest notes that sound natural, a few semitones past what was recorded. */
export function playableRange(inst: RecordedInstrument): { lo: number; hi: number } {
  let lo = 127;
  let hi = 0;
  for (const l of inst.layers) {
    const b = BANK_INFO[l.bank];
    if (!b || b.lo === undefined || b.hi === undefined) continue;
    lo = Math.min(lo, Math.max(l.lo ?? 0, b.lo - (l.semis || 0) - 4));
    hi = Math.max(hi, Math.min(l.hi ?? 127, b.hi - (l.semis || 0) + 5));
  }
  return { lo: Math.max(0, lo), hi: Math.min(127, hi) };
}

/** Every bank an instrument or kit reads. */
export function banksOf(instrumentId: string | null | undefined): string[] {
  const kit = recordedKit(instrumentId);
  if (kit) return [kit.bank];
  return [...new Set((recordedInstrument(instrumentId)?.layers || []).map((l) => l.bank))];
}
