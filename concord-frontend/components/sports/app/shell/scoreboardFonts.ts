import { Graduate, Fira_Sans, Fira_Mono } from 'next/font/google';

/** Sign lettering: headings only. */
const sign = Graduate({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--sb-font-sign' });
const text = Fira_Sans({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--sb-font-text' });
/** Plates and stat tables, so columns line up. */
const plate = Fira_Mono({ weight: ['500', '700'], subsets: ['latin'], display: 'swap', variable: '--sb-font-plate' });

export const scoreboardFontVars = `${sign.variable} ${text.variable} ${plate.variable}`;
