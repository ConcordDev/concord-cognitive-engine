import { Saira_Condensed, Albert_Sans, Spline_Sans_Mono } from 'next/font/google';

/** Room names, station labels, the page title. */
export const displayFont = Saira_Condensed({ weight: ['500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--rl-font-display' });
/** Controls and sentences. */
export const sansFont = Albert_Sans({ weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--rl-font-sans' });
/** Every issue key, hour total and money amount. */
export const monoFont = Spline_Sans_Mono({ weight: ['400', '500'], subsets: ['latin'], display: 'swap', variable: '--rl-font-mono' });

export const relayFontVars = `${displayFont.variable} ${sansFont.variable} ${monoFont.variable}`;
