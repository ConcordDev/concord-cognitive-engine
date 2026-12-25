/**
 * Recorded notes for the Studio's instruments: which files to take from each
 * public-domain collection. `re` names the note, the playing strength (`v`)
 * and the alternate take (`rr`) in a file name. `layers` lists the strengths
 * from soft to loud; names in one entry separated by | mean the same layer.
 *
 * kind: 'ring'  struck or plucked, rings out by itself
 *       'hold'  bowed or blown, looped so a note can last as long as you like
 *       'short' short bowed, plucked or tongued notes
 */
const N = '(?<n>[A-Ga-g][#b]?-?\\d)';
const re = (s) => new RegExp(s.replace('NOTE', N));

export const MELODIC = [
  // Keys
  { id: 'steinway', repo: 'vcsl', dir: 'Chordophones/Zithers/Grand Piano, Steinway B/Sus', re: re('_Close_NOTE_(?<v>vl\\d)_rr1'), layers: ['vl2', 'vl3', 'vl4'], every: 4, kind: 'ring', q: 'v4', maxSec: 9, player: 'Steinway B grand' },
  { id: 'upright', repo: 'vcsl', dir: 'Chordophones/Zithers/Upright Piano, Knight/Sustains', re: re('Player_(?<v>vl\\d)_rr1_NOTE\\.'), layers: ['vl1', 'vl2'], every: 4, kind: 'ring', q: 'v4', maxSec: 7, player: 'Knight upright' },
  { id: 'harpsichord', repo: 'vcsl', dir: 'Chordophones/Zithers/Harpsichord, French/Sustains', re: re('Normal_NOTE_rr1'), layers: null, every: 4, kind: 'ring', q: 'v4', maxSec: 5, player: 'French double harpsichord' },
  { id: 'fm-piano', repo: 'vcsl', dir: 'Electrophones/TX81Z/FM Piano', re: re('FMPiano_NOTE_(?<v>vl\\d)'), layers: ['vl1', 'vl2', 'vl3'], every: 4, kind: 'ring', q: 'v4', maxSec: 6, player: 'Yamaha TX81Z' },
  { id: 'organ-full', repo: 'vcsl', dir: 'Aerophones/Edge-blown Aerophones/Pipe Organ/Loud', re: re('Open_NOTE\\.'), layers: null, every: 6, kind: 'hold', q: 'v5', player: 'Church organ, full' },
  { id: 'organ-soft', repo: 'vcsl', dir: 'Aerophones/Edge-blown Aerophones/Pipe Organ/Quiet', re: re('Quiet_NOTE_rr1'), layers: null, every: 6, kind: 'hold', q: 'v5', player: 'Church organ, soft stops' },
  // Mallets and bells
  { id: 'marimba', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Marimba', re: re('Outrigger_NOTE_(?<v>\\w+)_01'), layers: ['soft', 'med', 'loud'], every: 4, kind: 'ring', q: 'v4', maxSec: 3.5, bar: true, player: 'Concert marimba' },
  { id: 'vibraphone', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets', re: re('soft_NOTE_(?<v>v\\d)_'), layers: ['v1', 'v2'], every: 3, kind: 'ring', q: 'v4', maxSec: 7, bar: true, player: 'Vibraphone, soft mallets' },
  { id: 'vibes-bowed', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Vibraphone/Bowed', re: re('bowed_NOTE_rr1'), layers: null, every: 3, kind: 'hold', q: 'v5', bar: true, player: 'Vibraphone, bowed' },
  { id: 'xylophone', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Xylophone/Medium Mallets', re: re('Medium_NOTE_(?<v>\\w\\w)_01'), layers: ['pp', 'ff'], every: 5, kind: 'ring', q: 'v4', maxSec: 2, bar: true, player: 'Xylophone' },
  { id: 'glockenspiel', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Glockenspiel', re: re('glock_(?<v>\\w+)_NOTE_0'), layers: ['soft', 'medium', 'loud'], every: 4, kind: 'ring', q: 'v4', maxSec: 4, bar: true, player: 'Glockenspiel' },
  { id: 'tubular-bells', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Tubular Bells 1', re: re('chimes_NOTE_(?<v>[pf]+)_'), layers: ['pp|p', 'f|ff|fff'], every: 2, kind: 'ring', q: 'v4', maxSec: 8, tuned: false, player: 'Tubular bells' },
  { id: 'hand-chimes', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Hand Chimes', re: re('sus_NOTE_r01'), layers: null, every: 3, kind: 'ring', q: 'v4', maxSec: 6, bar: true, player: 'Hand chimes' },
  { id: 'kalimba', repo: 'vcsl', dir: 'Idiophones/Plucked Idiophones/Kalimba, Tanzania', re: re('Main_NOTE_k'), layers: null, every: 3, kind: 'ring', q: 'v4', maxSec: 3, clear: true, bar: true, player: 'Kalimba from Tanzania' },
  { id: 'mbira', repo: 'vcsl', dir: 'Idiophones/Plucked Idiophones/Kalimba, Kenya', re: re('MainSpirit_NOTE_k'), layers: null, every: 3, kind: 'ring', q: 'v4', maxSec: 3, clear: true, bar: true, player: 'Mbira from Kenya' },
  { id: 'balafon', repo: 'vcsl', dir: 'Idiophones/Struck Idiophones/Balafon/Soft Mallet', re: re('softM_NOTE_(?<v>vl\\d)_'), layers: ['vl1', 'vl2', 'vl3'], every: 3, kind: 'ring', q: 'v4', maxSec: 2.5, bar: true, player: 'Balafon' },
  { id: 'glasses', repo: 'vcsl', dir: 'Idiophones/Friction Idiophones/Wine Glasses/Sustains/Slow', re: re('glass\\d_NOTE_Slow'), layers: null, every: 1, kind: 'hold', q: 'v5', player: 'Wine glasses, rubbed' },
  // Plucked
  { id: 'harp', repo: 'vcsl', dir: 'Chordophones/Composite Chordophones/Concert Harp', re: re('KSHarp_NOTE_(?<v>[a-z]+)\\d'), layers: ['p|mp|mf', 'f'], every: 4, kind: 'ring', q: 'v4', maxSec: 5, player: 'Concert harp' },
  { id: 'dan-tranh', repo: 'vcsl', dir: 'Chordophones/Zithers/Dan Tranh/Vibrato', re: re('^NOTE_vib_(?<v>\\w\\w)_1'), layers: ['mf', 'ff'], every: 3, kind: 'ring', q: 'v4', maxSec: 4, bends: true, player: 'Dan tranh, Vietnamese zither' },
  { id: 'strumstick', repo: 'vcsl', dir: 'Chordophones/Composite Chordophones/Strumstick/Finger', re: re('_Main_NOTE_(?<v>vl\\d)_rr'), layers: ['vl1', 'vl2', 'vl3'], every: 3, kind: 'ring', q: 'v4', maxSec: 4, player: 'Strumstick' },
  { id: 'archtop-pickup', repo: 'shinyguitar', dir: 'Samples/electric', re: re('^NOTE_(?<v>vl\\d)_rr(?<rr>\\d)_2'), layers: ['vl1', 'vl3', 'vl4'], takes: 2, every: 3, kind: 'ring', q: 'v3', maxSec: 5, player: 'Archtop guitar, pickup' },
  { id: 'archtop-mic', repo: 'shinyguitar', dir: 'Samples/acoustic', re: re('^NOTE_(?<v>vl\\d)_rr(?<rr>\\d)_1'), layers: ['vl1', 'vl3', 'vl4'], takes: 1, every: 3, kind: 'ring', q: 'v3', maxSec: 4.5, player: 'Archtop guitar, microphone' },
  { id: 'electric-guitar', repo: 'emilyguitar', dir: 'notes', re: re('^NOTE_(?<v>[mpf]+)_rr(?<rr>\\d)'), layers: ['p', 'mf', 'f'], takes: 2, every: 3, kind: 'ring', q: 'v3', maxSec: 6, player: 'Solid-body electric guitar' },
  // Bass
  { id: 'jazz-bass', repo: 'growlybass', dir: 'sustain', re: re('^NOTE_(?<v>[pf]+)_rr(?<rr>\\d)'), layers: ['p', 'f', 'ff'], takes: 2, every: 3, kind: 'ring', q: 'v3', maxSec: 5, player: 'Electric bass, roundwound' },
  { id: 'black-bass', repo: 'basses', dir: 'Samples/darkblack/reg', re: re('darkblack_NOTE_(?<v>[mpf]+)_rr(?<rr>\\d)'), layers: ['p', 'f'], takes: 2, every: 3, kind: 'ring', q: 'v3', maxSec: 5, player: 'Electric bass, flatwound' },
  { id: 'upright-bass', repo: 'doublebass', dir: 'pizz', re: re('^pizz_NOTE_(?<v>[pmf])(?<rr>[a-d])'), layers: ['p', 'm', 'f'], takes: 2, every: 3, kind: 'ring', q: 'v3', maxSec: 4, player: 'Double bass, plucked' },
  // Strings
  { id: 'violins', repo: 'vsco', dir: 'Strings/Violin Section/susVib', re: re('susVib_NOTE_(?<v>v\\d)'), layers: ['v1', 'v2'], every: 3, kind: 'hold', q: 'v5', player: 'Violin section' },
  { id: 'violas', repo: 'vsco', dir: 'Strings/Viola Section/susvib', re: re('susvib_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v2'], every: 3, kind: 'hold', q: 'v5', player: 'Viola section' },
  { id: 'cellos', repo: 'vsco', dir: 'Strings/Cello Section/susvib', re: re('susvib_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v3'], every: 3, kind: 'hold', q: 'v5', player: 'Cello section' },
  { id: 'contrabass', repo: 'vsco', dir: 'Strings/Solo Contrabass/SusVib', re: re('SusVib_NOTE_(?<v>v\\d)_rr1'), layers: ['v1', 'v3'], every: 4, kind: 'hold', q: 'v5', player: 'Contrabass, bowed' },
  { id: 'solo-violin', repo: 'vsco', dir: 'Strings/Solo Violin/Arco Vib', re: re('ArcoVib_NOTE_(?<v>[pf])'), layers: ['p', 'f'], every: 3, kind: 'hold', q: 'v5', player: 'Solo violin' },
  { id: 'violins-short', repo: 'vsco', dir: 'Strings/Violin Section/Spic', re: re('Spic_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v2'], takes: 2, every: 3, kind: 'short', q: 'v3', maxSec: 1.2, player: 'Violins, short bow' },
  { id: 'cellos-short', repo: 'vsco', dir: 'Strings/Cello Section/spic', re: re('spic_NOTE_(?<v>v\\d)_RR(?<rr>\\d)'), layers: ['v1', 'v2'], takes: 2, every: 4, kind: 'short', q: 'v3', maxSec: 1.4, player: 'Cellos, short bow' },
  { id: 'violins-plucked', repo: 'vsco', dir: 'Strings/Violin Section/Pizz', re: re('Pizz_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v2'], takes: 2, every: 3, kind: 'short', q: 'v3', maxSec: 1.5, player: 'Violins, plucked' },
  { id: 'cellos-plucked', repo: 'vsco', dir: 'Strings/Cello Section/pizzT', re: re('pizzT_NOTE_(?<v>v\\d)_RR(?<rr>\\d)'), layers: ['v1', 'v2'], takes: 2, every: 4, kind: 'short', q: 'v3', maxSec: 2, player: 'Cellos, plucked' },
  { id: 'violins-tremolo', repo: 'vsco', dir: 'Strings/Violin Section/Trem', re: re('Trem_NOTE_(?<v>v\\d)'), layers: ['v1', 'v2'], every: 3, kind: 'hold', q: 'v5', player: 'Violins, tremolo' },
  { id: 'cellos-tremolo', repo: 'vsco', dir: 'Strings/Cello Section/trem', re: re('trem_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v2'], every: 4, kind: 'hold', q: 'v5', player: 'Cellos, tremolo' },
  // Brass
  { id: 'trumpet', repo: 'vsco', dir: 'Brass/Trumpet/susvib', re: re('susvib_NOTE_(?<v>v\\d)_rr1'), layers: ['v1', 'v2'], every: 3, kind: 'hold', q: 'v5', player: 'Trumpet' },
  { id: 'trumpet-muted', repo: 'vsco', dir: 'Brass/Trumpet/harmonM-sus', re: re('harmonM-sus_NOTE_(?<v>v\\d)_rr1'), layers: ['v1', 'v3'], every: 3, kind: 'hold', q: 'v5', player: 'Trumpet, harmon mute' },
  { id: 'horn', repo: 'vsco', dir: 'Brass/F Horn/sus', re: re('sus_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v2', 'v3'], every: 4, kind: 'hold', q: 'v5', player: 'French horn' },
  { id: 'trombone', repo: 'vsco', dir: 'Brass/Tenor Trombone/sus', re: re('sus_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v2', 'v3'], every: 4, kind: 'hold', q: 'v5', player: 'Tenor trombone' },
  { id: 'tuba', repo: 'vsco', dir: 'Brass/Tuba/sus', re: re('sus_NOTE_(?<v>v\\d)_rr1'), layers: ['v1', 'v2', 'v3'], every: 4, kind: 'hold', q: 'v5', player: 'Tuba' },
  { id: 'trumpet-short', repo: 'vsco', dir: 'Brass/Trumpet/stac', re: re('stac_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v3'], takes: 2, every: 4, kind: 'short', q: 'v3', maxSec: 1.2, player: 'Trumpet, short' },
  { id: 'horn-short', repo: 'vsco', dir: 'Brass/F Horn/stac', re: re('stac_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v3'], takes: 2, every: 4, kind: 'short', q: 'v3', maxSec: 1.4, player: 'French horn, short' },
  { id: 'trombone-short', repo: 'vsco', dir: 'Brass/Tenor Trombone/stac', re: re('stac_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v3'], takes: 2, every: 4, kind: 'short', q: 'v3', maxSec: 1.2, player: 'Trombone, short' },
  { id: 'tuba-short', repo: 'vsco', dir: 'Brass/Tuba/stac', re: re('stac_NOTE_(?<v>v\\d)_rr(?<rr>\\d)'), layers: ['v1', 'v3'], takes: 1, every: 5, kind: 'short', q: 'v3', maxSec: 1.2, tuned: false, player: 'Tuba, short' },
  // Winds
  { id: 'flute', repo: 'vsco', dir: 'Woodwinds/Flute/susvib', re: re('susvib_NOTE_v1_1'), layers: null, every: 3, kind: 'hold', q: 'v5', player: 'Flute' },
  { id: 'clarinet', repo: 'vsco', dir: 'Woodwinds/Clarinet/susLong', re: re('susLong_NOTE_(?<v>v\\d)_rr1'), layers: ['v1', 'v3'], every: 3, kind: 'hold', q: 'v5', player: 'Clarinet' },
  { id: 'oboe', repo: 'vsco', dir: 'Woodwinds/Oboe/Vib', re: re('Vib_NOTE_(?<v>v\\d)_'), layers: ['v1', 'v3'], every: 3, kind: 'hold', q: 'v5', player: 'Oboe' },
  { id: 'bassoon', repo: 'vsco', dir: 'Woodwinds/Bassoon/vib', re: re('Bassoon_NOTE_(?<v>v\\d)_1'), layers: ['v1', 'v2'], every: 3, kind: 'hold', q: 'v5', player: 'Bassoon' },
  { id: 'tenor-sax', repo: 'vcsl', dir: 'Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato', re: re('Vib_Main_NOTE_var'), layers: null, every: 2, kind: 'hold', q: 'v5', player: 'Tenor saxophone' },
  { id: 'alto-sax', repo: 'weresax', dir: 'Samples/alto', re: re('^NOTE_(?<v>[pf])_rr1_cnd'), layers: ['p', 'f'], every: 3, kind: 'hold', q: 'v5', player: 'Alto saxophone' },
  { id: 'recorder', repo: 'vcsl', dir: 'Aerophones/Edge-blown Aerophones/Baroque Tenor Recorder/SusVib', re: re('SusVib_NOTE_rr1'), layers: null, every: 3, kind: 'hold', q: 'v5', player: 'Baroque tenor recorder' },
  { id: 'ocarina', repo: 'vcsl', dir: 'Aerophones/Edge-blown Aerophones/Ocarina, Typical/Sustains/SusVib', re: re('SusVib_NOTE\\.'), layers: null, every: 3, kind: 'hold', q: 'v5', player: 'Ocarina' },
  { id: 'harmonica', repo: 'vcsl', dir: 'Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Normal', re: re('Normal _NOTE\\.'), layers: null, every: 3, kind: 'hold', q: 'v5', player: 'Chromatic harmonica' },
];
