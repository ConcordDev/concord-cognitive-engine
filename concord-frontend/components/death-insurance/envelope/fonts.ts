import { Bellefair, Lato } from 'next/font/google';

/** Bellefair is cut like the lettering on engraved stationery. */
const title = Bellefair({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--se-title' });
const text = Lato({ subsets: ['latin'], weight: ['400', '700'], display: 'swap', variable: '--se-text' });
export const envelopeFonts = `${title.variable} ${text.variable}`;
