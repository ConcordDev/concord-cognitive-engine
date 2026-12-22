// The Commons faces: Gloock (the word "Social" and section titles), Onest (posts and
// controls, 16px), Geist Mono (counts and times). Same pattern as the other lens font files.
import { Gloock, Onest, Geist_Mono } from 'next/font/google';

export const commonsDisplay = Gloock({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--cm-font-display' });
export const commonsBody = Onest({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--cm-font-body' });
export const commonsMono = Geist_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--cm-font-mono' });

export const commonsFontVars = `${commonsDisplay.variable} ${commonsBody.variable} ${commonsMono.variable}`;
