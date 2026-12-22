import { Barlow_Condensed, Big_Shoulders, Chakra_Petch, Gloock, Graduate } from 'next/font/google';

/* The lettering a team's name is set in. Only the one on screen is downloaded. */
const varsity = Graduate({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, variable: '--tw-varsity' });
const heritage = Gloock({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, variable: '--tw-heritage' });
const speed = Barlow_Condensed({ weight: '800', style: 'italic', subsets: ['latin'], display: 'swap', preload: false, variable: '--tw-speed' });
const shoulders = Big_Shoulders({ weight: '800', subsets: ['latin'], display: 'swap', preload: false, variable: '--tw-shoulders' });
const tech = Chakra_Petch({ weight: '700', subsets: ['latin'], display: 'swap', preload: false, variable: '--tw-tech' });

export const teamFontVars = `${varsity.variable} ${heritage.variable} ${speed.variable} ${shoulders.variable} ${tech.variable}`;
