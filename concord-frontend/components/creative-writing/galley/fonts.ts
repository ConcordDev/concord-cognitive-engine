// The Galley faces: Literata (all prose, set like a printed page), Figtree
// (every control), Fragment Mono (counts and the proof strip only).
// Literata, not Newsreader: the Chat lens (The Notebook) already owns Newsreader
// in the Identity registry, and no two lenses share a look.
import { Literata, Figtree, Fragment_Mono } from 'next/font/google';

export const glProse = Literata({ weight: ['400', '500', '600'], style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', variable: '--gl-font-prose' });
export const glSans = Figtree({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--gl-font-sans' });
export const glMono = Fragment_Mono({ weight: ['400'], subsets: ['latin'], display: 'swap', variable: '--gl-font-mono' });

export const galleyFontVars = `${glProse.variable} ${glSans.variable} ${glMono.variable}`;
