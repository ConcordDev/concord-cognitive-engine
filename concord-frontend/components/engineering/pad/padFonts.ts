import { Architects_Daughter, Hanken_Grotesk, IBM_Plex_Mono } from 'next/font/google';

const hand = Architects_Daughter({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--cp-hand' });
const ui = Hanken_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--cp-ui' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], display: 'swap', variable: '--cp-mono' });

export const padFonts = `${hand.variable} ${ui.variable} ${mono.variable}`;
