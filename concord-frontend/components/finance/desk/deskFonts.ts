import { Besley, Libre_Franklin } from 'next/font/google';

const plate = Besley({ subsets: ['latin'], display: 'swap', variable: '--desk-plate' });
const ui = Libre_Franklin({ subsets: ['latin'], display: 'swap', variable: '--desk-ui' });

export const deskFonts = `${plate.variable} ${ui.variable}`;
