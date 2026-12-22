import { Fraunces, Nunito_Sans, Recursive } from 'next/font/google';

/** Headings and the quiet sentences. */
export const headFont = Fraunces({ subsets: ['latin'], display: 'swap', variable: '--cn-font-head' });
/** Everything you press and read. */
export const bodyFont = Nunito_Sans({ subsets: ['latin'], display: 'swap', variable: '--cn-font-body' });
/** Numbers and times. */
export const monoFont = Recursive({ subsets: ['latin'], display: 'swap', variable: '--cn-font-mono' });

export const cairnFontVars = `${headFont.variable} ${bodyFont.variable} ${monoFont.variable}`;
