import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next, Sofia_Sans_Condensed } from 'next/font/google';

const place = Sofia_Sans_Condensed({ subsets: ['latin'], display: 'swap', variable: '--fl-place' });
const ui = Atkinson_Hyperlegible_Next({ subsets: ['latin'], display: 'swap', variable: '--fl-ui' });
const mono = Atkinson_Hyperlegible_Mono({ subsets: ['latin'], display: 'swap', variable: '--fl-mono' });

export const flagFonts = `${place.variable} ${ui.variable} ${mono.variable}`;
