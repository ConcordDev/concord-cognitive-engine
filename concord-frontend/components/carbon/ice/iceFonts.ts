import { Encode_Sans_Semi_Expanded, Nanum_Gothic_Coding, Radio_Canada } from 'next/font/google';

const head = Encode_Sans_Semi_Expanded({ subsets: ['latin'], weight: ['600', '700'], display: 'swap', variable: '--ice-head' });
const ui = Radio_Canada({ subsets: ['latin'], display: 'swap', variable: '--ice-ui' });
const mono = Nanum_Gothic_Coding({ weight: ['400', '700'], preload: false, display: 'swap', variable: '--ice-mono' });

export const iceFonts = `${head.variable} ${ui.variable} ${mono.variable}`;
