import { Cabin, Rokkitt } from 'next/font/google';

/** Rokkitt is a slab face of the kind small-town notices were printed in. */
const print = Rokkitt({ subsets: ['latin'], display: 'swap', variable: '--cb-print' });
const text = Cabin({ subsets: ['latin'], display: 'swap', variable: '--cb-text' });
export const boardFonts = `${print.variable} ${text.variable}`;
