import { Barlow_Condensed, Barlow, JetBrains_Mono } from 'next/font/google';
import './skin.css';
import './jobbox.css';

const display = Barlow_Condensed({ subsets: ['latin'], weight: ['600', '700'], display: 'swap', variable: '--jb-display' });
const ui = Barlow({ subsets: ['latin'], weight: ['400', '500', '600'], display: 'swap', variable: '--jb-ui' });
const mono = JetBrains_Mono({ subsets: ['latin'], display: 'swap', variable: '--jb-mono' });

export const jobboxSkin = `lens-skin skin-jobbox ${display.variable} ${ui.variable} ${mono.variable}`;
