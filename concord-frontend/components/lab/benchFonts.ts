// The Bench faces: Inter for words, IBM Plex Mono for every number and id.
import { Inter, IBM_Plex_Mono } from 'next/font/google';

const ui = Inter({ subsets: ['latin'], display: 'swap', variable: '--bn-ui' });
const mono = IBM_Plex_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--bn-mono' });

export const benchFonts = `${ui.variable} ${mono.variable}`;
