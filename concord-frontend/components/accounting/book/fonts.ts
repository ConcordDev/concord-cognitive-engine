import { Commissioner, Inconsolata, Zilla_Slab } from 'next/font/google';

const head = Zilla_Slab({ subsets: ['latin'], weight: ['600', '700'], display: 'swap', variable: '--bk-head' });
const ui = Commissioner({ subsets: ['latin'], display: 'swap', variable: '--bk-ui' });
const sums = Inconsolata({ subsets: ['latin'], display: 'swap', variable: '--bk-sums' });

export const bookFonts = `${head.variable} ${ui.variable} ${sums.variable}`;
