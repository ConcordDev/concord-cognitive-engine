/**
 * Who recorded the studio's sounds. Everything here is public domain (CC0 1.0),
 * so nobody has to be named in your music. They are named because they earned it.
 * The same collections, pinned to exact versions, are in scripts/sounds/sources.mjs.
 */

export interface SoundSource { title: string; by: string; url: string }

export const SOUND_SOURCES: Record<string, SoundSource> = {
  vcsl: { title: 'Versilian Community Sample Library', by: 'Versilian Studios and contributors', url: 'https://github.com/sgossner/vcsl' },
  vsco: { title: 'VSCO 2 Community Edition', by: 'Versilian Studios', url: 'https://github.com/sgossner/vsco-2-ce' },
  virtuosity: { title: 'Virtuosity Drums', by: 'Versilian Studios and Karoryfer Samples', url: 'https://github.com/sfzinstruments/virtuosity_drums' },
  rusty: { title: 'Big Rusty Drums', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.big-rusty-drums' },
  unruly: { title: 'Unruly Drums', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.unruly-drums' },
  swirly: { title: 'Swirly Drums', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.swirly-drums' },
  gogodze: { title: 'Gogodze Phu Vol II', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii' },
  shinyguitar: { title: 'Shinyguitar', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.shinyguitar' },
  emilyguitar: { title: 'Emilyguitar', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.emilyguitar' },
  growlybass: { title: 'Growlybass', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.growlybass' },
  basses: { title: 'Black And Blue Basses', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.black-and-blue-basses' },
  weresax: { title: 'Weresax', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.weresax' },
  doublebass: { title: 'D. Smolken Double Bass', by: 'D. Smolken', url: 'https://github.com/sfzinstruments/dsmolken.double-bass' },
};

/** The tools that split a song and read its notes. */
export const SONG_TOOLS: Array<SoundSource & { what: string }> = [
  { title: 'Demucs', by: 'Meta AI Research', url: 'https://github.com/facebookresearch/demucs', what: 'Splits a song into vocals, drums, bass and the rest' },
  { title: 'Spleeter', by: 'Deezer Research', url: 'https://github.com/deezer/spleeter', what: 'Splits songs where Demucs is not available' },
  { title: 'Basic Pitch', by: 'Spotify Audio Intelligence Lab', url: 'https://github.com/spotify/basic-pitch', what: 'Turns a part into notes' },
];
