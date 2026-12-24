import { Petrona, Public_Sans } from 'next/font/google';

const name = Petrona({ subsets: ['latin'], display: 'swap', variable: '--ew-name' });
const ui = Public_Sans({ subsets: ['latin'], display: 'swap', variable: '--ew-ui' });

export const windowFonts = `${name.variable} ${ui.variable}`;
