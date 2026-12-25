import { Anton, Roboto_Mono, Rubik } from 'next/font/google';

const head = Anton({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--pf-head' });
const ui = Rubik({ subsets: ['latin'], display: 'swap', variable: '--pf-ui' });
const code = Roboto_Mono({ subsets: ['latin'], display: 'swap', variable: '--pf-num' });

export const platformFonts = [head, ui, code].map((f) => f.variable).join(' ');
