import { Source_Serif_4, Instrument_Sans, IBM_Plex_Mono } from 'next/font/google';
import './skin.css';
import './margin.css';

const display = Source_Serif_4({ subsets: ['latin'], display: 'swap', variable: '--mg-display' });
const ui = Instrument_Sans({ subsets: ['latin'], display: 'swap', variable: '--mg-ui' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], display: 'swap', variable: '--mg-mono' });

export const marginSkin = `lens-skin skin-margin ${display.variable} ${ui.variable} ${mono.variable}`;
