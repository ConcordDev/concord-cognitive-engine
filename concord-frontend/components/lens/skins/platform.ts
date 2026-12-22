import { Anton, Rubik, Roboto_Mono } from 'next/font/google';
import './skin.css';
import './platform.css';

const display = Anton({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--fit-display' });
const ui = Rubik({ subsets: ['latin'], display: 'swap', variable: '--fit-ui' });
const mono = Roboto_Mono({ subsets: ['latin'], display: 'swap', variable: '--fit-mono' });

export const platformSkin = `lens-skin skin-platform ${display.variable} ${ui.variable} ${mono.variable}`;
