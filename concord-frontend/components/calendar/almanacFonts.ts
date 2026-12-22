import { Literata, Manrope, Red_Hat_Mono } from 'next/font/google';

/** The Almanac faces: Literata for dates/titles, Manrope for controls,
 *  Red Hat Mono for times. Same one-module pattern as the animation
 *  table fonts (components/animation/table/tableFonts.ts). */
const almTitle = Literata({ subsets: ['latin'], weight: ['400', '600', '700'], variable: '--alm-font-literata', display: 'swap' });
const almBody = Manrope({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--alm-font-manrope', display: 'swap' });
const almMono = Red_Hat_Mono({ subsets: ['latin'], weight: ['400', '500', '700'], variable: '--alm-font-redhat', display: 'swap' });

export const almanacFontVars = `${almTitle.variable} ${almBody.variable} ${almMono.variable}`;
