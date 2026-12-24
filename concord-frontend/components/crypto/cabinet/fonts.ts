import { Marcellus, Wix_Madefor_Text } from 'next/font/google';

/** Marcellus is cut from Roman inscriptions, like the lettering on a coin. */
const engraved = Marcellus({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--cc-engraved' });
const text = Wix_Madefor_Text({ subsets: ['latin'], display: 'swap', variable: '--cc-text' });
export const cabinetFonts = `${engraved.variable} ${text.variable}`;
