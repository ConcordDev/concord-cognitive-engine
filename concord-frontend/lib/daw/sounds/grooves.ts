/**
 * Concord's grooves: original drum, bass, chord and melody parts, written as
 * notes rather than audio. A part placed in a song lands in the song's own
 * key and tempo and stays editable note by note.
 *
 * How to read a part
 *  - Drums: one string per piece, 16 characters to the bar ('|' only splits
 *    bars for the eye). X loud, x normal, o soft, g ghost, ? sometimes,
 *    2 3 4 6 a roll of that many hits, - nothing. `grid: 12` means triplets.
 *  - Bass: [beat, step, length, strength]. Step 1 is the chord's root, 5 its
 *    fifth, 8 the octave. One bar repeats over every chord unless more are given.
 *  - Chords: [beat, length, strength] hits, or `arp`, an order to play the notes in.
 *  - Melody: [beat, step, length, strength], counted in the song's scale from
 *    its home note. 8 is the octave above.
 */

export type ChordKind = 'triad' | '7' | '9' | 'add9' | 'sus2' | 'sus4' | '5' | 'dom';
export type Hit = readonly [beat: number, step: number, length: number, strength?: number];
export type Stab = readonly [beat: number, length: number, strength?: number];

export interface GrooveSet {
  id: string;
  name: string;
  /** Words people search for. */
  tags: string[];
  /** One line on what it is good for. */
  about: string;
  bpm: number;
  mode: 'minor' | 'major';
  /** 0..100. How late the off-beat sixteenths land. */
  swing?: number;
  /** Off-beat eighths land on the triplet, as in jazz and shuffles. */
  shuffle?: boolean;
  /** One chord per bar. */
  chords: ReadonlyArray<readonly [degree: number, kind: ChordKind]>;
  drums?: { kit: string; grid?: 12 | 16; rows: Record<string, string> };
  drums2?: { name: string; kit: string; grid?: 12 | 16; rows: Record<string, string> };
  bass?: { sound: string; low?: number; bars: ReadonlyArray<ReadonlyArray<Hit>> };
  keys?: { sound: string; around?: number; hits?: ReadonlyArray<ReadonlyArray<Stab>>; arp?: { order: readonly number[]; step: number; length?: number }; strum?: number };
  lead?: { sound: string; octave?: number; notes: ReadonlyArray<Hit> };
}

/** Row letters used below, and the drum note each one plays. */
export const ROWS: Record<string, { pitch: number; name: string }> = {
  K: { pitch: 36, name: 'Kick' }, S: { pitch: 38, name: 'Snare' }, C: { pitch: 39, name: 'Clap' }, R: { pitch: 37, name: 'Rim' },
  H: { pitch: 42, name: 'Closed Hat' }, P: { pitch: 44, name: 'Pedal Hat' }, O: { pitch: 46, name: 'Open Hat' }, D: { pitch: 51, name: 'Ride' }, Y: { pitch: 49, name: 'Crash' },
  L: { pitch: 45, name: 'Low Tom' }, T: { pitch: 50, name: 'High Tom' }, F: { pitch: 41, name: 'Floor Tom' },
  A: { pitch: 70, name: 'Shaker' }, M: { pitch: 54, name: 'Tambourine' }, B: { pitch: 56, name: 'Cowbell' }, V: { pitch: 75, name: 'Claves' },
  G: { pitch: 63, name: 'Conga' }, J: { pitch: 64, name: 'Low Conga' }, N: { pitch: 60, name: 'High Bongo' }, Q: { pitch: 61, name: 'Low Bongo' },
};

export const GROOVE_SETS: GrooveSet[] = [
  {
    id: 'boom-bap', name: 'Corner Store', tags: ['hip hop', 'boom bap', 'rap', '90s'], about: 'Dusty boom bap with an upright bass.', bpm: 88, mode: 'minor', swing: 58,
    chords: [[1, '7'], [4, '7'], [6, '7'], [5, '7']],
    drums: { kit: 'drums:kit-dusty', rows: {
      K: 'X------x--x-----|X--x---x--x----g', S: '----X--g-g--X---|----X--g----X--o', H: 'x-o-x-o-x-o-x-o-|x-o-x-o-x-o-x---', O: '----------------|--------------x-' } },
    bass: { sound: 'rec:upright-bass', bars: [[[0, 1, 1.2, 108], [1.75, 1, 0.25, 84], [2.5, 5, 0.5, 96], [3.25, 7, 0.5, 90]], [[0, 1, 1.2, 108], [1.75, 1, 0.25, 84], [2.5, 3, 0.5, 96], [3.5, 5, 0.5, 90]]] },
    keys: { sound: 'rec:lofi-keys', around: 60, hits: [[[0, 1.4, 92], [2.5, 0.9, 78]], [[0, 1.4, 92], [1.75, 0.5, 70], [3, 0.8, 80]]] },
    lead: { sound: 'rec:muted-trumpet', notes: [[0.5, 5, 0.5, 92], [1, 7, 0.5, 96], [1.5, 8, 1.5, 104], [3.5, 7, 0.5, 86], [4, 8, 0.75, 98], [5, 6, 1.5, 92], [8.5, 8, 0.5, 90], [9, 10, 0.5, 98], [9.5, 8, 1.5, 100], [12, 9, 0.75, 98], [13, 7, 1.5, 94]] },
  },
  {
    id: 'trap', name: 'Night Shift', tags: ['trap', 'hip hop', 'rap', '808', 'dark'], about: 'Half-time trap with rolling hats and a sliding 808.', bpm: 142, mode: 'minor',
    chords: [[1, 'triad'], [1, 'triad'], [6, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:808', rows: {
      K: 'X-----x---x-----|--x---X------x--', C: '--------X-------|--------X-------', H: 'x-x-x-x-x-3-x-x-|x-x-x-6-x-x-x3x-', O: '----------------|----------x-----' } },
    bass: { sound: 'bass-808', low: 28, bars: [[[0, 1, 1.4, 112], [1.5, 1, 0.9, 104], [2.5, 1, 1.4, 108]], [[0.5, 1, 1, 104], [1.5, 1, 1.6, 112], [3.25, 5, 0.7, 98]]] },
    keys: { sound: 'rec:music-box', around: 74, arp: { order: [0, 1, 2, 1, 2, 1, 0, 1], step: 0.5, length: 0.5 } },
    lead: { sound: 'rec:flute', notes: [[0, 8, 1.5, 96], [2, 7, 0.5, 86], [2.5, 8, 0.5, 90], [3, 10, 1, 98], [4, 8, 2.5, 96], [8, 10, 1.5, 98], [10, 8, 1, 90], [11, 6, 1, 88], [12, 9, 1.5, 98], [14, 7, 1.5, 90]] },
  },
  {
    id: 'drill', name: 'Cold Block', tags: ['drill', 'hip hop', 'rap', 'uk', 'dark'], about: 'Skippy drill hats and a gliding low end.', bpm: 142, mode: 'minor',
    chords: [[1, 'triad'], [6, 'triad'], [4, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:808', rows: {
      K: 'X-----x-------x-|----X-----x-----', S: '--------X-----x-|------------X---', H: 'x--x--x-x--x--x-|x--x--x-x--x-3x-', R: '------o---------|---o------o-----' } },
    bass: { sound: 'bass-808', low: 28, bars: [[[0, 1, 1.4, 112], [1.5, 1, 1.5, 104], [3.5, 8, 0.4, 100]], [[0, 1, 0.9, 108], [1, 8, 0.45, 100], [1.5, 5, 1, 102], [2.5, 1, 1.4, 108]]] },
    keys: { sound: 'rec:felt-piano', around: 64, arp: { order: [0, 2, 1, 2, 0, 2, 1, 2], step: 0.5, length: 0.6 } },
    lead: { sound: 'rec:violins', octave: 1, notes: [[0, 5, 1, 94], [1, 8, 2.5, 100], [4, 8, 1, 94], [5, 6, 2.5, 96], [8, 8, 1, 96], [9, 6, 1, 90], [10, 4, 1.5, 92], [12, 5, 1, 96], [13, 7, 2.5, 98]] },
  },
  {
    id: 'lofi', name: 'Rainy Window', tags: ['lo-fi', 'chill', 'study', 'hip hop', 'jazz'], about: 'Slow and soft, for studying or late nights.', bpm: 78, mode: 'major', swing: 52,
    chords: [[4, '9'], [3, '7'], [2, '9'], [1, '7']],
    drums: { kit: 'drums:kit-dusty', rows: {
      K: 'x------x--x-----|x--g------x--x--', R: '----x-------x---|----x-------x--g', H: 'o-g-o-g-o-g-o-g-|o-g-o-g-o-g-ogo-' } },
    bass: { sound: 'rec:upright-bass', bars: [[[0, 1, 1.7, 96], [2.5, 5, 0.5, 80], [3, 1, 0.9, 88]], [[0, 1, 1.7, 96], [2.5, 1, 0.5, 78], [3.25, 5, 0.6, 84]]] },
    keys: { sound: 'rec:dream-keys', around: 62, hits: [[[0, 2.2, 82], [2.75, 1, 66]], [[0, 1.6, 82], [1.75, 0.4, 62], [2.5, 1.4, 72]]], strum: 0.02 },
    lead: { sound: 'rec:clean-guitar', octave: 0, notes: [[0.5, 8, 0.5, 82], [1, 10, 0.75, 88], [2, 9, 0.5, 80], [2.5, 8, 1, 84], [5, 7, 0.5, 80], [5.5, 9, 1.5, 88], [8.5, 8, 0.5, 82], [9, 9, 0.5, 84], [9.5, 11, 1.5, 90], [12, 10, 1, 88], [13, 8, 2.5, 82]] },
  },
  {
    id: 'house', name: 'Warehouse Light', tags: ['house', 'dance', 'electronic', 'club'], about: 'Four on the floor with piano stabs.', bpm: 124, mode: 'minor',
    chords: [[1, '7'], [1, '7'], [6, '7'], [7, 'triad']],
    drums: { kit: 'drums:kit-tight', rows: {
      K: 'X---X---X---X---', C: '----X-------X---', O: '--x---x---x---x-', H: 'o-g-o-g-o-g-o-go', A: 'g-o-g-o-g-o-g-o-' } },
    drums2: { name: 'Congas', kit: 'drums:kit-hands', rows: { G: '---x--x----x--o-|---x--x---x-x-o-', J: 'o-------x-------|o-------x-----x-', M: '----x-------x---' } },
    bass: { sound: 'rec:flat-bass', bars: [[[0.5, 1, 0.4, 104], [1.25, 1, 0.2, 86], [1.5, 1, 0.4, 100], [2.5, 8, 0.4, 104], [3.25, 7, 0.2, 88], [3.5, 5, 0.4, 96]]] },
    keys: { sound: 'rec:upright-piano', around: 64, hits: [[[0, 0.35, 104], [0.75, 0.35, 94], [1.5, 0.35, 100], [2.5, 0.35, 98], [3.25, 0.5, 96]]] },
    lead: { sound: 'saw-lead', notes: [[0, 8, 0.4, 92], [0.75, 8, 0.4, 88], [1.5, 10, 0.4, 94], [2.5, 9, 0.4, 90], [3.25, 8, 0.6, 90], [4, 5, 0.4, 90], [4.75, 7, 0.4, 88], [5.5, 8, 1.5, 94], [8, 8, 0.4, 92], [8.75, 8, 0.4, 88], [9.5, 10, 0.4, 94], [10.5, 12, 0.4, 96], [11.25, 10, 0.6, 92], [12, 9, 1.5, 94], [14, 7, 1.5, 90]] },
  },
  {
    id: 'deep-house', name: 'Low Tide', tags: ['deep house', 'house', 'electronic', 'chill', 'club'], about: 'Warm, late and unhurried.', bpm: 120, mode: 'minor', swing: 30,
    chords: [[1, '9'], [1, '9'], [4, '9'], [4, '9']],
    drums: { kit: 'drums:808', rows: {
      K: 'X---X---X---X---', C: '----x-------x---|----x-------x--g', O: '--o---o---o---o-', H: '---g---g--g----g', R: '------o--o------|---o------o-----' } },
    bass: { sound: 'sub-bass', bars: [[[0, 1, 0.7, 106], [1.5, 1, 0.4, 94], [2.75, 8, 0.25, 92], [3.25, 7, 0.6, 96]], [[0, 1, 0.7, 106], [1.75, 5, 0.25, 90], [2.5, 7, 0.9, 98]]] },
    keys: { sound: 'keys-ep', around: 62, hits: [[[0, 0.6, 92], [1.75, 0.4, 82], [3, 0.7, 86]], [[0.5, 0.9, 88], [2.75, 1, 84]]] },
    lead: { sound: 'rec:alto-sax', notes: [[1, 5, 0.5, 86], [1.5, 7, 0.5, 90], [2, 8, 1.75, 98], [4.5, 7, 0.5, 86], [5, 5, 2, 90], [9, 8, 0.5, 90], [9.5, 9, 0.5, 92], [10, 11, 1.5, 98], [12, 10, 0.75, 92], [13, 8, 2, 90]] },
  },
  {
    id: 'techno', name: 'Pressure Room', tags: ['techno', 'electronic', 'dark', 'club', 'driving'], about: 'Driving and dark, built to loop.', bpm: 132, mode: 'minor',
    chords: [[1, '5'], [1, '5'], [1, '5'], [2, '5']],
    drums: { kit: 'drums:808', rows: {
      K: 'X---X---X---X---', H: '--x---x---x---x-', O: '--o---o---o---o-|--o---o---o--oo-', C: '----------------|------------x---', R: 'g--g--g--g-g----|g--g--g--g--g-g-' } },
    bass: { sound: 'sub-bass', bars: [[[0.25, 1, 0.2, 90], [0.5, 1, 0.2, 98], [0.75, 1, 0.2, 90], [1.25, 1, 0.2, 90], [1.5, 1, 0.2, 98], [1.75, 1, 0.2, 90], [2.25, 1, 0.2, 90], [2.5, 1, 0.2, 98], [2.75, 1, 0.2, 90], [3.25, 1, 0.2, 90], [3.5, 8, 0.2, 98], [3.75, 1, 0.2, 90]]] },
    keys: { sound: 'saw-lead', around: 52, hits: [[[0.75, 0.2, 86], [2.25, 0.2, 80]], [[0.75, 0.2, 86], [2.25, 0.2, 80], [3.5, 0.3, 90]]] },
  },
  {
    id: 'garage', name: 'Two Step Home', tags: ['uk garage', '2-step', 'electronic', 'dance'], about: 'Swung two-step with chopped keys.', bpm: 132, mode: 'minor', swing: 64,
    chords: [[1, '9'], [6, '7'], [4, '9'], [5, '7']],
    drums: { kit: 'drums:kit-tight', rows: {
      K: 'X---------x-----|X------x--x-----', S: '----X-------X---', H: 'x-ox-xo-x-ox-xo-|x-ox-xo-xoox-x--', O: '--------------x-', R: '-------o-o------|---o-----o----o-' } },
    bass: { sound: 'sub-bass', bars: [[[0, 1, 0.4, 108], [0.75, 1, 0.2, 90], [1.5, 8, 0.4, 100], [2.5, 1, 0.7, 104], [3.75, 7, 0.2, 92]], [[0, 1, 0.4, 108], [1.25, 5, 0.4, 96], [2.5, 1, 0.4, 104], [3.25, 3, 0.4, 94]]] },
    keys: { sound: 'organ', around: 64, hits: [[[0, 0.25, 98], [0.75, 0.2, 84], [1.5, 0.25, 92], [2.75, 0.5, 90]], [[0.5, 0.25, 92], [1.75, 0.25, 84], [2.5, 0.25, 94], [3.25, 0.4, 86]]] },
    lead: { sound: 'rec:vibraphone', notes: [[0.5, 9, 0.5, 90], [1, 10, 0.75, 94], [2.5, 8, 1, 90], [4.5, 8, 0.5, 90], [5, 10, 1.5, 96], [8.5, 11, 0.5, 92], [9, 8, 1.5, 96], [11.25, 6, 0.5, 84], [12, 7, 0.75, 92], [13, 9, 2, 94]] },
  },
  {
    id: 'dnb', name: 'Fast Lane', tags: ['drum and bass', 'dnb', 'jungle', 'electronic', 'fast'], about: 'Rolling breaks over a deep sub.', bpm: 174, mode: 'minor',
    chords: [[1, '9'], [1, '9'], [6, '7'], [7, 'add9']],
    drums: { kit: 'drums:kit-tight', rows: {
      K: 'X---------x-----|X-x-------x-----', S: '----X--g-g--X--g|----X--g-g-gX---', D: 'x-o-x-o-x-o-x-o-', H: '-g-g-g-g-g-g-g-g' } },
    bass: { sound: 'sub-bass', low: 26, bars: [[[0, 1, 2.4, 110], [2.5, 1, 0.9, 98], [3.5, 5, 0.5, 96]], [[0, 1, 1.4, 110], [1.5, 7, 0.9, 98], [2.5, 1, 1.4, 104]]] },
    keys: { sound: 'pad-warm', around: 62, hits: [[[0, 3.9, 84]]] },
    lead: { sound: 'rec:glockenspiel', octave: 0, notes: [[0, 5, 1, 84], [1.5, 8, 0.5, 86], [2, 9, 1.5, 92], [4, 10, 1, 90], [5.5, 9, 0.5, 86], [6, 5, 1.5, 88], [8, 8, 1, 90], [9.5, 10, 0.5, 90], [10, 12, 1.5, 96], [12, 11, 1, 92], [13.5, 9, 2, 90]] },
  },
  {
    id: 'afrobeats', name: 'Lagos Evening', tags: ['afrobeats', 'afro', 'dance', 'pop'], about: 'Bouncing percussion and bright guitar.', bpm: 104, mode: 'major', swing: 18,
    chords: [[1, 'add9'], [5, 'triad'], [6, '7'], [4, 'add9']],
    drums: { kit: 'drums:808', rows: {
      K: 'X-----x-X-------|X-----x-X-----x-', R: '---x--x---x-x---', H: 'o-g-o-g-o-g-o-g-', C: '----------------|------------x---' } },
    drums2: { name: 'Hand percussion', kit: 'drums:kit-hands', rows: { A: 'x-ox-ox-x-ox-ox-', G: '--x---x-x---x-x-|--x---x-x--xx-x-', J: 'x--------x------|x--------x----x-', B: '----o-------o---' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 0.7, 106], [1.5, 1, 0.4, 94], [2, 5, 0.4, 98], [3, 8, 0.4, 96], [3.5, 5, 0.4, 90]], [[0, 1, 0.7, 106], [0.75, 1, 0.2, 84], [1.5, 3, 0.4, 94], [2, 5, 0.9, 98], [3.5, 1, 0.4, 92]]] },
    keys: { sound: 'rec:clean-guitar', around: 66, arp: { order: [0, 2, 1, 2, 3, 2, 1, 2], step: 0.5, length: 0.35 } },
    lead: { sound: 'rec:marimba', octave: 1, notes: [[0, 5, 0.4, 92], [0.75, 5, 0.4, 88], [1.5, 3, 0.4, 90], [2, 2, 0.4, 84], [2.5, 3, 1, 92], [4, 5, 0.4, 92], [4.75, 5, 0.4, 88], [5.5, 2, 1.5, 90], [8, 6, 0.4, 94], [8.75, 6, 0.4, 88], [9.5, 5, 0.4, 90], [10, 3, 1, 92], [12, 4, 0.4, 90], [12.75, 5, 0.4, 90], [13.5, 6, 0.4, 94], [14, 5, 1.5, 92]] },
  },
  {
    id: 'amapiano', name: 'Pretoria Nights', tags: ['amapiano', 'house', 'south africa', 'dance', 'log drum'], about: 'Shakers, soft keys and a log-drum style bass.', bpm: 112, mode: 'minor', swing: 24,
    chords: [[1, '9'], [4, '9'], [7, '7'], [3, '7']],
    drums: { kit: 'drums:kit-tight', rows: {
      K: 'X---x---x---x---', R: '------x-----x---|---x--x-----x--o', H: '--o---o---o---o-' } },
    drums2: { name: 'Shakers', kit: 'drums:kit-hands', rows: { A: 'xoxoxoxoxoxoxoxo', G: '----------x--x--|------o---x--x-x', V: 'x--x------x-----' } },
    bass: { sound: 'rec:balafon', low: 40, bars: [[[0.75, 1, 0.4, 108], [1.5, 1, 0.4, 100], [2.25, 8, 0.4, 108], [2.75, 5, 0.4, 96], [3.5, 1, 0.4, 104]], [[0.5, 1, 0.4, 104], [1.25, 5, 0.4, 100], [1.75, 8, 0.4, 108], [3, 7, 0.4, 98], [3.5, 5, 0.4, 100]]] },
    keys: { sound: 'keys-ep', around: 64, hits: [[[0, 1.4, 86], [1.75, 0.4, 76], [2.5, 1.2, 82]], [[0, 0.9, 84], [1.5, 2.2, 80]]] },
    lead: { sound: 'rec:grand-piano', notes: [[0.5, 9, 0.5, 90], [1, 10, 0.5, 92], [1.5, 12, 1, 98], [3, 10, 0.75, 88], [4.5, 11, 0.5, 92], [5, 10, 0.5, 88], [5.5, 8, 1.5, 92], [8.5, 9, 0.5, 90], [9, 11, 1.5, 94], [11, 9, 0.75, 86], [12.5, 10, 0.5, 92], [13, 9, 0.5, 86], [13.5, 7, 1.5, 88]] },
  },
  {
    id: 'reggaeton', name: 'Calle Caliente', tags: ['reggaeton', 'latin', 'dembow', 'dance', 'pop'], about: 'The dembow beat, ready for a voice.', bpm: 94, mode: 'minor',
    chords: [[1, 'triad'], [6, 'triad'], [3, 'triad'], [7, 'triad']],
    drums: { kit: 'drums:808', rows: {
      K: 'X---X---X---X---', S: '---x--x----x--x-', H: 'o-o-o-o-o-o-o-o-', O: '----------------|--------------x-' } },
    bass: { sound: 'bass-808', low: 28, bars: [[[0, 1, 0.7, 110], [0.75, 1, 0.7, 98], [1.5, 1, 0.4, 100], [2, 1, 0.7, 106], [2.75, 1, 0.7, 98], [3.5, 5, 0.4, 96]]] },
    keys: { sound: 'rec:plucked-strings', around: 64, arp: { order: [0, 1, 2, 1, 0, 2, 1, 2], step: 0.5, length: 0.4 } },
    lead: { sound: 'rec:flute', notes: [[0, 8, 0.7, 94], [0.75, 8, 0.7, 88], [1.5, 7, 0.4, 86], [2, 5, 1.5, 90], [4, 8, 0.7, 94], [4.75, 10, 0.7, 94], [5.5, 9, 0.4, 88], [6, 8, 1.5, 92], [8, 7, 0.7, 92], [8.75, 7, 0.7, 88], [9.5, 8, 0.4, 88], [10, 10, 1.5, 96], [12, 9, 0.7, 94], [12.75, 9, 0.7, 88], [13.5, 11, 0.4, 92], [14, 9, 1.5, 92]] },
  },
  {
    id: 'funk', name: 'Block Party', tags: ['funk', 'soul', 'disco', 'groove', 'live band'], about: 'Tight live funk with horns.', bpm: 104, mode: 'minor', swing: 14,
    chords: [[1, '9'], [1, '9'], [4, '9'], [1, '9']],
    drums: { kit: 'drums:kit-rock', rows: {
      K: 'X-x-------x--x--|X-x----x--x-----', S: '----X--g-g--X--g|----X--g-g--X-g-', H: 'x-x-x-x-x-x-x-x-', O: '----------------|--------------x-' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 0.4, 114], [0.5, 1, 0.2, 90], [1.25, 7, 0.2, 94], [1.5, 8, 0.4, 104], [2.5, 1, 0.2, 98], [3.25, 5, 0.2, 94], [3.5, 7, 0.4, 100]], [[0, 1, 0.4, 114], [0.5, 1, 0.2, 90], [1.75, 8, 0.2, 98], [2.5, 7, 0.4, 100], [3, 5, 0.4, 96], [3.5, 4, 0.4, 92]]] },
    keys: { sound: 'rec:clean-guitar', around: 64, hits: [[[0.25, 0.15, 84], [0.75, 0.15, 92], [1.5, 0.15, 84], [1.75, 0.15, 92], [2.75, 0.15, 88], [3.25, 0.15, 84], [3.75, 0.15, 92]]] },
    lead: { sound: 'rec:brass-stabs', octave: 0, notes: [[0, 8, 0.3, 112], [0.5, 8, 0.3, 104], [1.75, 10, 0.3, 112], [4, 8, 0.3, 112], [4.5, 7, 0.3, 104], [5.75, 8, 0.3, 112], [6.5, 5, 0.3, 100], [8, 8, 0.3, 112], [8.5, 8, 0.3, 104], [9.75, 11, 0.3, 114], [12, 10, 0.3, 112], [12.5, 8, 0.3, 104], [13.5, 7, 0.3, 104], [14, 8, 0.4, 114]] },
  },
  {
    id: 'neo-soul', name: 'Velvet Couch', tags: ['neo soul', 'soul', 'r&b', 'rnb', 'warm'], about: 'Laid-back R&B with rich chords.', bpm: 82, mode: 'minor', swing: 46,
    chords: [[4, '9'], [7, '9'], [3, '7'], [6, '7']],
    drums: { kit: 'drums:kit-jazz', rows: {
      K: 'X------x-x------|X--x-----x----g-', R: '----x-------x---|----x-------x--g', H: 'x-o-x-ogx-o-x-o-|x-o-x-o-x-ogx-o-' } },
    bass: { sound: 'rec:flat-bass', bars: [[[0, 1, 1.1, 106], [1.75, 1, 0.2, 84], [2.25, 5, 0.6, 96], [3, 8, 0.4, 94], [3.5, 7, 0.4, 88]], [[0, 1, 1.4, 106], [2.25, 3, 0.4, 92], [2.75, 5, 0.9, 96]]] },
    keys: { sound: 'keys-ep', around: 62, hits: [[[0, 1.6, 88], [1.75, 0.4, 72], [2.75, 1, 80]], [[0, 1.2, 88], [1.5, 0.5, 74], [2.25, 1.5, 82]]], strum: 0.015 },
    lead: { sound: 'rec:jazz-guitar', notes: [[0.5, 8, 0.5, 86], [1, 9, 0.5, 90], [1.5, 11, 1, 96], [3, 8, 0.75, 86], [4.5, 7, 0.5, 86], [5, 9, 1.5, 94], [7.25, 11, 0.5, 86], [8, 10, 1, 94], [9.5, 9, 0.5, 86], [10, 7, 1.5, 90], [12.5, 8, 0.5, 86], [13, 10, 0.5, 90], [13.5, 12, 1.5, 94]] },
  },
  {
    id: 'rock', name: 'Garage Door', tags: ['rock', 'band', 'guitar', 'energetic'], about: 'Loud guitars and a straight beat.', bpm: 126, mode: 'minor',
    chords: [[1, '5'], [6, '5'], [3, '5'], [7, '5']],
    drums: { kit: 'drums:kit-rock', rows: {
      K: 'X-----x-X-x-----|X-----x-X-x---x-', S: '----X-------X---|----X-------X-xx', H: 'X-x-X-x-X-x-X-x-', Y: 'X---------------|----------------' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 0.45, 112], [0.5, 1, 0.45, 100], [1, 1, 0.45, 106], [1.5, 1, 0.45, 100], [2, 1, 0.45, 110], [2.5, 1, 0.45, 100], [3, 1, 0.45, 106], [3.5, 5, 0.45, 102]]] },
    keys: { sound: 'rec:crunch-guitar', around: 48, hits: [[[0, 1.4, 112], [1.5, 0.45, 98], [2, 0.9, 108], [3, 0.45, 100], [3.5, 0.45, 104]]] },
    lead: { sound: 'rec:crunch-guitar', octave: 1, notes: [[0, 5, 1, 104], [1, 3, 0.5, 96], [1.5, 1, 0.5, 98], [2, 3, 1.75, 106], [4, 3, 1, 104], [5, 1, 0.5, 96], [5.5, 3, 0.5, 98], [6, 1, 1.75, 104], [8, 5, 1, 106], [9, 7, 0.5, 100], [9.5, 5, 0.5, 98], [10, 3, 1.75, 104], [12, 4, 1, 104], [13, 2, 2.5, 106]] },
  },
  {
    id: 'indie', name: 'Open Road', tags: ['indie', 'rock', 'pop', 'bright', 'guitar'], about: 'Bright and driving, for a road trip.', bpm: 138, mode: 'major',
    chords: [[1, 'triad'], [5, 'triad'], [6, 'triad'], [4, 'triad']],
    drums: { kit: 'drums:kit-rock', rows: {
      K: 'X---x---X---x---|X---x---X-x-x---', S: '----X-------X---|----X-------X--x', D: 'x-o-x-o-x-o-x-o-', M: '----o-------o---' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 0.9, 110], [1, 1, 0.9, 100], [2, 1, 0.9, 106], [3, 1, 0.45, 100], [3.5, 5, 0.45, 96]]] },
    keys: { sound: 'rec:clean-guitar', around: 62, hits: [[[0, 0.9, 98], [1, 0.4, 86], [1.5, 0.4, 92], [2.5, 0.4, 92], [3, 0.4, 86], [3.5, 0.4, 92]]], strum: 0.012 },
    lead: { sound: 'rec:clean-guitar', octave: 1, notes: [[0, 5, 1, 96], [1, 3, 0.5, 88], [1.5, 5, 1.5, 94], [3, 3, 0.75, 88], [4, 2, 1, 94], [5, 5, 2.5, 96], [8, 3, 1, 96], [9, 1, 0.5, 88], [9.5, 3, 1.5, 94], [11, 5, 0.75, 90], [12, 6, 1, 98], [13, 4, 2.5, 94]] },
  },
  {
    id: 'swing', name: 'Basement Club', tags: ['jazz', 'swing', 'live band', 'club'], about: 'Walking bass and brushed-up swing.', bpm: 138, mode: 'major', shuffle: true,
    chords: [[2, '7'], [5, '7'], [1, '7'], [6, '7']],
    drums: { kit: 'drums:kit-jazz', grid: 12, rows: {
      D: 'x--x-ox--x-o', P: '---x-----x--', K: 'g-----g-----|g-----g---g-', S: '-----g------|--------g--g' } },
    bass: { sound: 'rec:upright-bass', bars: [[[0, 1, 0.9, 106], [1, 3, 0.9, 96], [2, 5, 0.9, 102], [3, 4, 0.9, 96]], [[0, 1, 0.9, 106], [1, 2, 0.9, 96], [2, 3, 0.9, 102], [3, 5, 0.9, 96]]] },
    keys: { sound: 'rec:grand-piano', around: 60, hits: [[[0, 0.9, 78], [1.5, 0.4, 88]], [[0.5, 0.4, 84], [2.5, 0.9, 80]]] },
    lead: { sound: 'rec:tenor-sax', notes: [[0, 6, 0.5, 96], [0.5, 8, 0.5, 90], [1, 9, 0.5, 98], [1.5, 11, 1, 100], [3, 10, 0.5, 90], [3.5, 8, 0.5, 86], [4, 7, 1, 98], [5.5, 9, 0.5, 90], [6, 5, 1.5, 94], [8, 7, 0.5, 92], [8.5, 8, 0.5, 90], [9, 10, 1.5, 98], [11, 8, 0.75, 88], [12, 10, 0.5, 94], [12.5, 8, 0.5, 88], [13, 6, 2, 92]] },
  },
  {
    id: 'pop', name: 'Main Stage', tags: ['pop', 'bright', 'radio', 'uplifting'], about: 'Big, clean and singable.', bpm: 112, mode: 'major',
    chords: [[6, '7'], [4, 'add9'], [1, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:kit-tight', rows: {
      K: 'X-----x-X-------|X-----x-X--x----', S: '----X-------X---', C: '----x-------x---', H: 'x-x-x-x-x-x-x-x-', O: '----------------|--------------x-' } },
    bass: { sound: 'sub-bass', bars: [[[0, 1, 1.4, 108], [1.5, 1, 0.45, 98], [2, 1, 1.4, 104], [3.5, 5, 0.45, 96]]] },
    keys: { sound: 'rec:grand-piano', around: 64, hits: [[[0, 0.9, 96], [1, 0.45, 82], [1.5, 0.45, 88], [2, 0.9, 92], [3, 0.45, 82], [3.5, 0.45, 86]]] },
    lead: { sound: 'saw-lead', notes: [[0, 8, 0.5, 96], [0.5, 8, 0.5, 90], [1, 10, 1, 98], [2.5, 8, 0.5, 88], [3, 7, 0.75, 88], [4, 6, 1, 94], [5, 8, 1.5, 96], [8, 8, 0.5, 96], [8.5, 8, 0.5, 90], [9, 10, 0.5, 96], [9.5, 12, 1.5, 100], [12, 11, 1, 96], [13, 9, 2, 94]] },
  },
  {
    id: 'synthwave', name: 'Neon Highway', tags: ['synthwave', '80s', 'retro', 'electronic', 'drive'], about: 'Eighties night drive.', bpm: 100, mode: 'minor',
    chords: [[1, 'triad'], [6, 'triad'], [3, 'triad'], [7, 'triad']],
    drums: { kit: 'drums:808', rows: {
      K: 'X-------X-------|X-------X-x-----', S: '----X-------X---', H: 'x-x-x-x-x-x-x-x-', T: '----------------|-------------xx-', L: '----------------|---------------x' } },
    bass: { sound: 'saw-lead', low: 33, bars: [[[0, 1, 0.2, 104], [0.25, 1, 0.2, 86], [0.5, 1, 0.2, 94], [0.75, 1, 0.2, 86], [1, 1, 0.2, 100], [1.25, 1, 0.2, 86], [1.5, 1, 0.2, 94], [1.75, 1, 0.2, 86], [2, 1, 0.2, 104], [2.25, 1, 0.2, 86], [2.5, 1, 0.2, 94], [2.75, 1, 0.2, 86], [3, 8, 0.2, 100], [3.25, 1, 0.2, 86], [3.5, 8, 0.2, 94], [3.75, 1, 0.2, 86]]] },
    keys: { sound: 'pad-warm', around: 62, hits: [[[0, 3.9, 88]]] },
    lead: { sound: 'rec:fm-piano', octave: 1, notes: [[0, 5, 1.5, 96], [1.5, 3, 0.5, 86], [2, 1, 1.5, 92], [4, 3, 1.5, 96], [5.5, 1, 0.5, 86], [6, 6, 1.5, 96], [8, 5, 1.5, 96], [9.5, 7, 0.5, 90], [10, 3, 1.5, 92], [12, 4, 1, 92], [13, 2, 2.5, 92]] },
  },
  {
    id: 'reggae', name: 'Harbour Dub', tags: ['reggae', 'dub', 'chill', 'island'], about: 'One drop with an off-beat skank.', bpm: 74, mode: 'minor', shuffle: true,
    chords: [[1, 'triad'], [4, 'triad'], [1, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:kit-tight', grid: 12, rows: {
      K: '------X-----|------X---g-', R: '------x-----|------x-----', H: 'x-ox-ox-ox-o', O: '-----------x|------------' } },
    bass: { sound: 'rec:flat-bass', bars: [[[0, 1, 0.9, 112], [1.5, 1, 0.4, 98], [2, 3, 0.9, 104], [3, 5, 0.9, 100]], [[0.5, 1, 0.4, 104], [1, 1, 0.9, 110], [2.5, 5, 0.4, 98], [3, 3, 0.9, 102]]] },
    keys: { sound: 'organ', around: 66, hits: [[[0.5, 0.2, 96], [1.5, 0.2, 96], [2.5, 0.2, 96], [3.5, 0.2, 96]]] },
    lead: { sound: 'rec:harmonica', notes: [[0.5, 5, 0.5, 90], [1, 8, 1.5, 98], [3, 7, 0.75, 88], [4, 8, 1, 94], [5, 6, 2, 92], [8.5, 8, 0.5, 90], [9, 10, 1.5, 98], [11, 8, 0.75, 88], [12, 9, 1, 94], [13, 7, 2, 90]] },
  },
  {
    id: 'gospel', name: 'Sunday Best', tags: ['gospel', 'soul', 'ballad', 'church', 'uplifting'], about: 'Organ, piano and a slow 12/8 sway.', bpm: 68, mode: 'major', shuffle: true,
    chords: [[1, 'add9'], [4, '9'], [2, '7'], [5, 'sus4']],
    drums: { kit: 'drums:kit-rock', grid: 12, rows: {
      K: 'X-----x--x--|X-----x-----', S: '---X-----X--|---X-----X-g', H: 'xooxooxooxoo', Y: 'x-----------|------------' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 1.4, 106], [1.5, 5, 0.45, 92], [2, 1, 1.4, 102], [3.5, 3, 0.45, 92]]] },
    keys: { sound: 'rec:church-organ', around: 62, hits: [[[0, 3.8, 82]]] },
    lead: { sound: 'rec:grand-piano', notes: [[0, 8, 1, 96], [1, 9, 0.5, 90], [1.5, 10, 1.25, 98], [3, 12, 0.75, 94], [4, 13, 1, 100], [5, 12, 0.5, 90], [5.5, 10, 0.5, 90], [6, 8, 1.5, 94], [8, 9, 1, 96], [9, 11, 1.5, 98], [11, 9, 0.75, 88], [12, 8, 1.5, 94], [14, 9, 1.75, 92]] },
  },
  {
    id: 'folk', name: 'Front Porch', tags: ['folk', 'country', 'acoustic', 'bright', 'simple'], about: 'Strummed strings and a train beat.', bpm: 108, mode: 'major',
    chords: [[1, 'triad'], [4, 'triad'], [1, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:kit-hands', rows: {
      K: 'X-------x-------', S: '----x-------x---', A: 'o-goo-goo-goo-go', M: '----x-------x---' } },
    bass: { sound: 'rec:upright-bass', bars: [[[0, 1, 0.9, 104], [2, 5, 0.9, 98]]] },
    keys: { sound: 'rec:strumstick', around: 64, hits: [[[0, 0.9, 98], [1, 0.4, 82], [1.5, 0.4, 90], [2.5, 0.4, 90], [3, 0.4, 82], [3.5, 0.4, 88]]], strum: 0.018 },
    lead: { sound: 'rec:harmonica', notes: [[0, 5, 1, 94], [1, 8, 1.5, 98], [3, 9, 0.75, 90], [4, 8, 1, 94], [5, 6, 2, 92], [8, 5, 1, 94], [9, 8, 1, 94], [10, 10, 1.5, 98], [12, 9, 2.5, 96]] },
  },
  {
    id: 'bossa', name: 'Copa Morning', tags: ['bossa nova', 'latin', 'jazz', 'brazil', 'chill'], about: 'Soft bossa for a slow morning.', bpm: 126, mode: 'major',
    chords: [[1, '7'], [6, '7'], [2, '9'], [5, '7']],
    drums: { kit: 'drums:kit-jazz', rows: {
      K: 'x-----x-x-----x-', R: 'x-----x-----x---|----x-----x-----', H: 'ogogogogogogogog' } },
    drums2: { name: 'Shaker and claves', kit: 'drums:kit-hands', rows: { A: 'x-oox-oox-oox-oo', V: 'x-----x-----x---|----x-----x-----' } },
    bass: { sound: 'rec:upright-bass', bars: [[[0, 1, 1.4, 102], [1.5, 5, 0.45, 92], [2, 5, 1.4, 98], [3.5, 1, 0.45, 90]]] },
    keys: { sound: 'rec:jazz-guitar', around: 60, hits: [[[0, 0.9, 82], [1.5, 0.4, 88], [3, 0.4, 84]], [[0.5, 0.4, 84], [2, 0.4, 82], [3, 0.9, 86]]] },
    lead: { sound: 'rec:flute', notes: [[0, 10, 1.5, 92], [1.5, 9, 0.5, 86], [2, 8, 0.5, 86], [2.5, 7, 1.5, 90], [4, 8, 1.5, 92], [6, 10, 1.75, 92], [8, 11, 1.5, 94], [9.5, 10, 0.5, 86], [10, 9, 0.5, 86], [10.5, 8, 1.25, 90], [12, 9, 1.5, 92], [14, 7, 1.75, 88]] },
  },
  {
    id: 'disco', name: 'Mirror Ball', tags: ['disco', 'funk', 'dance', '70s'], about: 'Octave bass, strings and open hats.', bpm: 118, mode: 'minor',
    chords: [[1, '7'], [4, '7'], [7, '7'], [3, '7']],
    drums: { kit: 'drums:kit-rock', rows: {
      K: 'X---X---X---X---', S: '----X-------X---', O: '--x---x---x---x-', H: 'x---x---x---x---', C: '----o-------o---' } },
    bass: { sound: 'rec:finger-bass', bars: [[[0, 1, 0.4, 110], [0.5, 8, 0.4, 100], [1, 1, 0.4, 106], [1.5, 8, 0.4, 100], [2, 1, 0.4, 110], [2.5, 8, 0.4, 100], [3, 1, 0.2, 104], [3.25, 3, 0.2, 94], [3.5, 5, 0.4, 98]]] },
    keys: { sound: 'rec:clean-guitar', around: 66, hits: [[[0.5, 0.15, 90], [0.75, 0.15, 82], [1.5, 0.15, 90], [2.25, 0.15, 82], [2.5, 0.15, 90], [3.5, 0.15, 90], [3.75, 0.15, 82]]] },
    lead: { sound: 'rec:strings', octave: 1, notes: [[0, 5, 1.5, 96], [1.5, 7, 0.5, 90], [2, 8, 1.75, 98], [4, 8, 1.5, 96], [5.5, 7, 0.5, 90], [6, 6, 1.75, 94], [8, 7, 1.5, 96], [9.5, 6, 0.5, 90], [10, 4, 1.75, 92], [12, 5, 1.5, 94], [13.5, 7, 0.5, 90], [14, 5, 1.75, 92]] },
  },
  {
    id: 'tension', name: 'Something Below', tags: ['cinematic', 'film', 'tension', 'suspense', 'game', 'dark'], about: 'Ticking strings for a scene about to turn.', bpm: 92, mode: 'minor',
    chords: [[1, 'triad'], [1, 'sus2'], [6, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:kit-cinematic', rows: {
      K: 'X---------x-----|X---------------', L: '--------x---x-x-|------x-x---x-xx' } },
    bass: { sound: 'rec:contrabass', low: 28, bars: [[[0, 1, 3.8, 88]]] },
    keys: { sound: 'rec:short-strings', around: 58, arp: { order: [0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 2, 0, 1, 0], step: 0.25, length: 0.2 } },
    lead: { sound: 'rec:solo-violin', octave: 0, notes: [[0, 8, 3.5, 82], [4, 9, 3.5, 88], [8, 10, 2, 94], [10, 8, 1.75, 86], [12, 9, 3.75, 92]] },
  },
  {
    id: 'epic', name: 'Last Stand', tags: ['cinematic', 'film', 'epic', 'trailer', 'orchestral', 'game'], about: 'Full orchestra for the big moment.', bpm: 120, mode: 'minor',
    chords: [[1, 'triad'], [6, 'triad'], [3, 'triad'], [7, 'triad']],
    drums: { kit: 'drums:kit-cinematic', rows: {
      K: 'X-------X--X----|X-------X--X--X-', F: '--x-x-x---x-x-x-', L: 'x-----x-x-----x-|x-----x-x---xxxx', Y: 'X---------------|----------------' } },
    bass: { sound: 'rec:cellos', low: 36, bars: [[[0, 1, 0.45, 112], [0.5, 1, 0.2, 90], [0.75, 1, 0.2, 90], [1, 1, 0.45, 104], [1.5, 1, 0.2, 90], [1.75, 1, 0.2, 90], [2, 1, 0.45, 110], [2.5, 1, 0.2, 90], [2.75, 1, 0.2, 90], [3, 5, 0.45, 104], [3.5, 3, 0.45, 100]]] },
    keys: { sound: 'rec:strings', around: 62, hits: [[[0, 3.9, 104]]] },
    lead: { sound: 'rec:french-horn', notes: [[0, 8, 2, 110], [2, 5, 1, 102], [3, 8, 1, 104], [4, 10, 3, 114], [7, 9, 1, 102], [8, 10, 2, 112], [10, 12, 2, 116], [12, 11, 1.5, 110], [13.5, 9, 2.5, 112]] },
  },
  {
    id: 'ambient', name: 'Slow Dawn', tags: ['ambient', 'chill', 'meditation', 'film', 'pad'], about: 'Wide, still and patient. No drums.', bpm: 66, mode: 'major',
    chords: [[1, 'add9'], [6, '7'], [4, 'add9'], [5, 'sus4']],
    bass: { sound: 'rec:dark-drone', low: 33, bars: [[[0, 1, 3.9, 76]]] },
    keys: { sound: 'rec:glass-choir', around: 64, hits: [[[0, 3.9, 80]]] },
    lead: { sound: 'rec:harp', octave: 1, notes: [[0, 5, 0.5, 78], [0.5, 3, 0.5, 70], [1, 2, 2, 76], [4, 3, 0.5, 78], [4.5, 1, 0.5, 70], [5, 5, 2, 78], [8, 6, 0.5, 78], [8.5, 5, 0.5, 72], [9, 1, 2, 76], [12, 5, 0.5, 78], [12.5, 2, 0.5, 72], [13, 1, 2, 74]] },
  },
  {
    id: 'toy-box', name: 'Toy Box', tags: ['game', 'cute', 'film', 'magic', 'children', 'slow'], about: 'A gentle toy-box tune for games and stories.', bpm: 96, mode: 'major', shuffle: true,
    chords: [[1, 'triad'], [6, 'triad'], [2, 'triad'], [5, 'triad']],
    drums: { kit: 'drums:kit-hands', grid: 12, rows: { A: 'o--o--o--o--', V: 'o-----o-----' } },
    bass: { sound: 'rec:plucked-strings', low: 40, bars: [[[0, 1, 0.9, 92], [2, 5, 0.9, 84]]] },
    keys: { sound: 'rec:kalimba', around: 67, arp: { order: [0, 1, 2, 1], step: 1 / 3, length: 0.6 } },
    lead: { sound: 'rec:music-box', octave: 1, notes: [[0, 5, 1, 90], [1, 3, 0.5, 80], [1.5, 5, 0.5, 84], [2, 8, 1.5, 94], [4, 6, 1, 88], [5, 3, 0.5, 80], [5.5, 5, 0.5, 82], [6, 6, 1.5, 88], [8, 4, 1, 86], [9, 6, 0.5, 82], [9.5, 8, 0.5, 88], [10, 9, 1.5, 94], [12, 7, 1, 88], [13, 5, 2, 86]] },
  },
];
