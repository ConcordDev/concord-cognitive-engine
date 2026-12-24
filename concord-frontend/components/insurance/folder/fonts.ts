import { Cousine, Reddit_Sans } from 'next/font/google';

const ui = Reddit_Sans({ subsets: ['latin'], display: 'swap', variable: '--pf-ui' });
const typed = Cousine({ subsets: ['latin'], weight: ['400', '700'], display: 'swap', variable: '--pf-typed' });

export const folderFonts = `${ui.variable} ${typed.variable}`;
