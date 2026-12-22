import { Besley, Public_Sans, DM_Mono } from 'next/font/google';
import './skin.css';
import './passbook.css';

const display = Besley({ subsets: ['latin'], display: 'swap', variable: '--pb-display' });
const ui = Public_Sans({ subsets: ['latin'], display: 'swap', variable: '--pb-ui' });
const mono = DM_Mono({ subsets: ['latin'], weight: ['400', '500'], display: 'swap', variable: '--pb-mono' });

export const passbookSkin = `lens-skin skin-passbook ${display.variable} ${ui.variable} ${mono.variable}`;
