import { Anton, Cormorant_Garamond, Fredoka, Hind, Limelight, Syne_Mono } from 'next/font/google';

const head = Limelight({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--bo-head' });
const ui = Hind({ weight: ['400', '500', '700'], subsets: ['latin'], display: 'swap', variable: '--bo-ui' });
const code = Syne_Mono({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--bo-code' });
// Only some guest pages use these, so they are fetched when a page asks for them.
const book = Cormorant_Garamond({ weight: ['500', '700'], subsets: ['latin'], display: 'swap', preload: false, variable: '--bo-book' });
const poster = Anton({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, variable: '--bo-poster' });
const round = Fredoka({ weight: ['500', '700'], subsets: ['latin'], display: 'swap', preload: false, variable: '--bo-round' });

export const boxFonts = [head, ui, code, book, poster, round].map((f) => f.variable).join(' ');
