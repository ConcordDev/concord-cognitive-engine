// The Counter's faces: Shrikhand (recipe names, room names: a 1970s cookbook headline),
// Plus Jakarta Sans (every control and the reading), Martian Mono (quantities, times, timers).
// Same pattern as the other lens font files; none of these faces is claimed by another lens.
import { Shrikhand, Plus_Jakarta_Sans, Martian_Mono } from 'next/font/google';

export const counterDisplay = Shrikhand({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--ct-font-display' });
export const counterBody = Plus_Jakarta_Sans({ weight: ['400', '500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--ct-font-body' });
export const counterMono = Martian_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--ct-font-mono' });

export const counterFontVars = `${counterDisplay.variable} ${counterBody.variable} ${counterMono.variable}`;
