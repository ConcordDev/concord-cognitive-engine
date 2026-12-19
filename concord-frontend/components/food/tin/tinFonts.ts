// The Recipe Tin faces: Young Serif (recipe titles), Hanken Grotesk (controls and body),
// Kode Mono (quantities, times and timers). Same pattern as the other lens font files.
import { Young_Serif, Hanken_Grotesk, Kode_Mono, Caveat } from 'next/font/google';

export const tinDisplay = Young_Serif({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--tin-font-display' });
export const tinBody = Hanken_Grotesk({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--tin-font-body' });
export const tinMono = Kode_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--tin-font-mono' });

export const tinHand = Caveat({ weight: ['500', '700'], subsets: ['latin'], display: 'swap', variable: '--tin-font-hand' });

export const tinFontVars = `${tinDisplay.variable} ${tinBody.variable} ${tinMono.variable} ${tinHand.variable}`;
