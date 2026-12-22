import { Sofia_Sans, Sofia_Sans_Condensed, Sofia_Sans_Extra_Condensed } from 'next/font/google';

/* One family at three widths: normal for reading, condensed for figures, extra condensed for headings and scores. */
const sign = Sofia_Sans_Extra_Condensed({ weight: ['700', '800'], subsets: ['latin'], display: 'swap', variable: '--sb-font-sign' });
const text = Sofia_Sans({ weight: ['400', '500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--sb-font-text' });
const plate = Sofia_Sans_Condensed({ weight: ['500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--sb-font-plate' });

export const scoreboardFontVars = `${sign.variable} ${text.variable} ${plate.variable}`;
