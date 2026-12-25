import { Abril_Fatface, Alegreya_Sans } from 'next/font/google';

const head = Abril_Fatface({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--tk-head' });
const ui = Alegreya_Sans({ weight: ['400', '500', '700'], subsets: ['latin'], display: 'swap', variable: '--tk-ui' });

export const trunkFonts = `${head.variable} ${ui.variable}`;
