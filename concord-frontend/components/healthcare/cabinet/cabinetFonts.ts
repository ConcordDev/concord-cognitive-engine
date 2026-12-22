import { IBM_Plex_Serif, Inter_Tight, IBM_Plex_Mono } from 'next/font/google';

/** Names and section titles. */
export const serifFont = IBM_Plex_Serif({ subsets: ['latin'], weight: ['500', '600'], display: 'swap', variable: '--cb-font-serif' });
/** Everything you press and read. */
export const sansFont = Inter_Tight({ subsets: ['latin'], display: 'swap', variable: '--cb-font-sans' });
/** Doses, strengths, times and counts. */
export const monoFont = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], display: 'swap', variable: '--cb-font-mono' });

export const cabinetFontVars = `${serifFont.variable} ${sansFont.variable} ${monoFont.variable}`;
