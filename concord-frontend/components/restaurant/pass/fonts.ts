import { Antonio, Host_Grotesk } from 'next/font/google';

const head = Antonio({ subsets: ['latin'], display: 'swap', variable: '--ps-head' });
const ui = Host_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--ps-ui' });

export const passFonts = `${head.variable} ${ui.variable}`;
