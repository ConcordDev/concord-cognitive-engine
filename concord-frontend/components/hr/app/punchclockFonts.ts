import { Big_Shoulders, Mulish, Sometype_Mono } from 'next/font/google';

/** Room names, card names, stamp labels. */
export const displayFont = Big_Shoulders({ weight: ['600', '700'], subsets: ['latin'], display: 'swap', variable: '--pc-font-display' });
/** Controls and sentences. */
export const sansFont = Mulish({ weight: ['400', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--pc-font-sans' });
/** Every time, hour total and money amount. */
export const monoFont = Sometype_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--pc-font-mono' });

export const punchclockFontVars = `${displayFont.variable} ${sansFont.variable} ${monoFont.variable}`;
