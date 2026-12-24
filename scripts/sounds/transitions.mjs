/**
 * Swells, reversed cymbals, scrapes and zaps for joining one part to the next,
 * from the orchestral collections listed in sources.mjs.
 * [id, name, longest seconds, tags, collection, file, play backwards]
 */
const V = 'Idiophones/Struck Idiophones';
const M = 'Miscellania Raw/Misc 1';
export const TRANSITIONS = [
  ['swell-cymbal-short', 'Cymbal swell, 1.5 s', 5, 'riser build crescendo trailer', 'vcsl', `${V}/Suspended Cymbal 1/susCymb1_cresc_1.5s.wav`],
  ['swell-cymbal-mid', 'Cymbal swell, 4 s', 8, 'riser build crescendo trailer', 'vcsl', `${V}/Suspended Cymbal 1/susCymb1_cresc_4s.wav`],
  ['swell-cymbal-long', 'Cymbal swell, 7.5 s', 12, 'riser build crescendo trailer', 'vcsl', `${V}/Suspended Cymbal 1/susCymb1_cresc_7.5s.wav`],
  ['swell-dark-short', 'Dark cymbal swell, 2.5 s', 6, 'riser build crescendo film', 'vcsl', `${V}/Suspended Cymbal 2/susCymb2_cresc_2.5s2.wav`],
  ['swell-dark-long', 'Dark cymbal swell, 7 s', 12, 'riser build crescendo film', 'vcsl', `${V}/Suspended Cymbal 2/susCymb2_cresc_7s.wav`],
  ['swell-drum-short', 'Bass drum build, short', 5, 'riser build crescendo thunder trailer', 'vcsl', 'Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_cresc_short.wav'],
  ['swell-drum-mid', 'Bass drum build', 8, 'riser build crescendo thunder trailer', 'vcsl', 'Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_cresc_med.wav'],
  ['reverse-cymbal', 'Reversed cymbal, 2 s', 2, 'reverse riser suck back transition', 'vcsl', `${V}/Suspended Cymbal 1/susCymb1_hit_fff1.wav`, 1],
  ['reverse-cymbal-long', 'Reversed cymbal, 4 s', 4, 'reverse riser suck back transition', 'vcsl', `${V}/Suspended Cymbal 1/susCymb1_hit_f1.wav`, 1],
  ['reverse-gong', 'Reversed gong, 5 s', 5, 'reverse riser dark trailer transition', 'vcsl', `${V}/Gong 1/gong_fff.wav`, 1],
  ['bowed-cymbal-1', 'Bowed cymbal 1', 8, 'eerie horror tension film', 'vcsl', `${V}/Suspended Cymbal 2/susCymb2_bowed_2.wav`],
  ['bowed-cymbal-2', 'Bowed cymbal 2', 8, 'eerie horror tension film', 'vcsl', `${V}/Suspended Cymbal 2/susCymb2_bowed_4.wav`],
  ['bowed-cymbal-3', 'Bowed cymbal 3', 8, 'eerie horror tension film', 'vcsl', `${V}/Suspended Cymbal 2/susCymb2_bowed_6.wav`],
  ['gong-scrape', 'Gong scrape', 9, 'horror tension metal film', 'vcsl', `${V}/Gong 1/gong_scrape_mf.wav`],
  ['chimes-up', 'Chimes, up', 6, 'magic sparkle shimmer transition', 'vcsl', `${V}/Mark Trees/Legacy/windchimes_asc1.wav`],
  ['chimes-down', 'Chimes, down', 6, 'magic sparkle shimmer transition', 'vcsl', `${V}/Mark Trees/Legacy/windchimes_desc1.wav`],
  ['chimes-fast', 'Chimes, quick', 5, 'magic sparkle shimmer transition', 'vcsl', `${V}/Mark Trees/Legacy/windchimes_fastAsc1.wav`],
  ['bell-tree-1', 'Bell tree sweep 1', 6, 'magic sparkle shimmer game', 'vcsl', `${V}/Bell Tree - Legacy/bell_tree_scrape1.wav`],
  ['bell-tree-2', 'Bell tree sweep 2', 6, 'magic sparkle shimmer game', 'vcsl', `${V}/Bell Tree - Legacy/bell_tree_metalscrape1.wav`],
  ['flexatone-1', 'Flexatone wobble', 3, 'cartoon funny spooky', 'vcsl', `${V}/Flexatone/flexatone1.wav`],
  ['flexatone-2', 'Flexatone, long', 5, 'cartoon funny spooky', 'vcsl', `${V}/Flexatone/flexatone_long.wav`],
  ['vibraslap', 'Vibraslap', 3, 'rattle western funny', 'vcsl', `${V}/Vibraslap/Legacy/vibraslap_rr1.wav`],
  ['siren-whistle-1', 'Siren whistle 1', 6, 'cartoon rise fall funny', 'vcsl', 'Aerophones/Free Aerophones/Siren/Main_SirenWhistle-002.wav'],
  ['siren-whistle-2', 'Siren whistle 2', 6, 'cartoon rise fall funny', 'vcsl', 'Aerophones/Free Aerophones/Siren/Main_SirenWhistle-008.wav'],
  ['brick-scrape', 'Brick scrape', 5, 'stone drag tomb horror', 'vsco', `${M}/brick_scrape.wav`],
  ['chain-grind', 'Chain grind', 6, 'metal drag horror industrial', 'vsco', `${M}/chain_grind.wav`],
  ['alien-1', 'Alien call 1', 6, 'sci-fi creature game', 'vsco', `${M}/alien1.wav`],
  ['alien-2', 'Alien call 2', 6, 'sci-fi creature game', 'vsco', `${M}/alien4.wav`],
  ['alien-3', 'Alien call 3', 6, 'sci-fi creature game', 'vsco', `${M}/alien6.wav`],
  ['zap-1', 'Zap 1', 3, 'laser sci-fi electric game', 'vsco', `${M}/zap1.wav`],
  ['zap-2', 'Zap 2', 3, 'laser sci-fi electric game', 'vsco', `${M}/zap3.wav`],
  ['zap-3', 'Zap 3', 3, 'laser sci-fi electric game', 'vsco', `${M}/zap6.wav`],
  ['zap-4', 'Zap 4', 3, 'laser sci-fi electric game', 'vsco', `${M}/zap10.wav`],
  ['metal-shimmer-1', 'Metal shimmer 1', 6, 'ring resonance sci-fi', 'vsco', `${M}/vibraring1.wav`],
  ['metal-shimmer-2', 'Metal shimmer 2', 6, 'ring resonance sci-fi', 'vsco', `${M}/vibraring3.wav`],
];
