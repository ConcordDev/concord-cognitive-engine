import { Archivo_Narrow, Archivo, Space_Mono } from 'next/font/google';

/** Row text and the status flaps. */
export const narrowFont = Archivo_Narrow({ weight: ['500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--db-font-narrow' });
/** Controls and sentences. */
export const sansFont = Archivo({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--db-font-sans' });
/** Codes, quantities and times. */
export const monoFont = Space_Mono({ weight: ['400', '700'], subsets: ['latin'], display: 'swap', variable: '--db-font-mono' });

export const departureFontVars = `${narrowFont.variable} ${sansFont.variable} ${monoFont.variable}`;
