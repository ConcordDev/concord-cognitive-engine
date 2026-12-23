import { Karla, Patrick_Hand, Yeseva_One } from 'next/font/google';

const sign = Yeseva_One({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--hall-sign' });
const hand = Patrick_Hand({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--hall-hand' });
const ui = Karla({ subsets: ['latin'], display: 'swap', variable: '--hall-ui' });

export const hallFonts = `${sign.variable} ${hand.variable} ${ui.variable}`;
