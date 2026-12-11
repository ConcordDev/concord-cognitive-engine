// Chambers faces: Crimson Pro (pleadings, contracts, titles), Schibsted
// Grotesk (controls), Anonymous Pro (docket numbers, time entries, money).
// Same pattern as components/market/house/houseFonts.ts.
import { Crimson_Pro, Schibsted_Grotesk, Anonymous_Pro } from 'next/font/google';

export const chambersDisplay = Crimson_Pro({ weight: ['500', '600', '700'], style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', variable: '--ch-font-display' });
export const chambersBody = Schibsted_Grotesk({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--ch-font-body' });
export const chambersMono = Anonymous_Pro({ weight: ['400', '700'], subsets: ['latin'], display: 'swap', variable: '--ch-font-mono' });

export const chambersFontVars = `${chambersDisplay.variable} ${chambersBody.variable} ${chambersMono.variable}`;
