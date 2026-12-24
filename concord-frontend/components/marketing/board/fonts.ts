import { Domine, Radio_Canada } from 'next/font/google';

const news = Domine({ subsets: ['latin'], display: 'swap', variable: '--cb-news' });
const ui = Radio_Canada({ subsets: ['latin'], display: 'swap', variable: '--cb-ui' });

export const boardFonts = `${news.variable} ${ui.variable}`;
