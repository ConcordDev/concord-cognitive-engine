// The Fridge Door faces: Gabarito (room and card titles), Lexend (controls and body, 16px),
// Azeret Mono (times, dates and amounts). Same pattern as the other lens font files.
import { Gabarito, Lexend, Azeret_Mono } from 'next/font/google';

export const doorDisplay = Gabarito({ weight: ['600', '700'], subsets: ['latin'], display: 'swap', variable: '--fd-font-display' });
export const doorBody = Lexend({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--fd-font-body' });
export const doorMono = Azeret_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--fd-font-mono' });

export const doorFontVars = `${doorDisplay.variable} ${doorBody.variable} ${doorMono.variable}`;
