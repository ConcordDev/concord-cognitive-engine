/**
 * The frame round each app: the material the top bar, the side bar, the strip
 * under the top bar and the phone's bottom bar are made of while that app is
 * open. Buttons never move; only the material, its light and the thin inlay in
 * the app's accent change.
 *
 * An app gets a line here when it is redesigned, taken from its identity in
 * docs/LENS_REDESIGN_PLAYBOOK.md. Until then the frame is plain, tinted with
 * the hue of its icon. Both the quiet text and the inlay can carry normal
 * text on the lit material (tests/app-frame.test.ts).
 */

import type { CSSProperties } from 'react';
import { APP_ICONS } from './app-icons';
import { parentApp } from './shelf';
import { tone } from './tone';

export type Grain = 'wood' | 'metal' | 'cloth' | 'glass' | 'stone' | 'plain';
export interface AppFrame { base: string; accent: string; grain: Grain }

/** Home, settings and anything that isn't an app: Concord's own night. */
export const HOME_FRAME: AppFrame = { base: '#0b0e15', accent: '#ffe6be', grain: 'plain' };

const FRAMES: Readonly<Record<string, readonly [base: string, accent: string, grain: Grain]>> = {
  accounting: ['#1c2a4c', '#d0ab62', 'cloth'],
  animation: ['#383735', '#97bff3', 'metal'],
  art: ['#312d28', '#f69b67', 'cloth'],
  board: ['#4d3017', '#ffa38f', 'stone'],
  bounties: ['#573919', '#edc073', 'wood'],
  calendar: ['#3b2a1b', '#71b7e8', 'cloth'],
  carbon: ['#153242', '#93d3ec', 'metal'],
  chat: ['#1e2a44', '#f4918f', 'cloth'],
  code: ['#14181d', '#4fd39a', 'plain'],
  conkay: ['#11161e', '#ff8a3d', 'metal'],
  'creative-writing': ['#2b2924', '#7cc18b', 'cloth'],
  crypto: ['#1a2342', '#d9bb74', 'metal'],
  'death-insurance': ['#3c1e34', '#b3c9ab', 'cloth'],
  dtus: ['#1d2032', '#dcb964', 'glass'],
  education: ['#42190f', '#d9b36a', 'wood'],
  engineering: ['#1d4230', '#9bc3ff', 'stone'],
  environment: ['#1d3a33', '#ff99cc', 'cloth'],
  'film-studios': ['#29313a', '#f79c92', 'metal'],
  events: ['#14181a', '#a5d8d4', 'metal'],
  finance: ['#3a2314', '#cfa65c', 'wood'],
  fitness: ['#1b1d1e', '#5fd0cc', 'stone'],
  food: ['#333f1b', '#f4b47d', 'stone'],
  graph: ['#12143a', '#ffd584', 'glass'],
  healthcare: ['#1f3f41', '#f3b36b', 'metal'],
  hr: ['#314037', '#e8d6a6', 'metal'],
  insurance: ['#0f4146', '#f0b657', 'cloth'],
  lab: ['#364244', '#ffb895', 'metal'],
  manufacturing: ['#17191c', '#ffcb45', 'metal'],
  market: ['#4a1320', '#d8b26a', 'cloth'],
  marketing: ['#17359b', '#ffd84a', 'plain'],
  marketplace: ['#5a2a1a', '#b9cba9', 'cloth'],
  'mental-health': ['#3a3d3a', '#d3c6ad', 'stone'],
  music: ['#231d1b', '#f87686', 'cloth'],
  news: ['#0b1c35', '#74bcff', 'glass'],
  photos: ['#1c1c1e', '#f17969', 'plain'],
  podcast: ['#2a2d30', '#f2997c', 'stone'],
  projects: ['#1c1d20', '#ff7d3a', 'plain'],
  realestate: ['#0e3a2b', '#d5b26b', 'glass'],
  research: ['#242650', '#eadcb8', 'cloth'],
  restaurant: ['#23262a', '#c9a2ea', 'metal'],
  travel: ['#43210f', '#7fd6c2', 'cloth'],
  retail: ['#472c1a', '#e2b057', 'wood'],
  sports: ['#0f2b1f', '#ffd766', 'metal'],
  studio: ['#1e1813', '#ffb84f', 'metal'],
  trades: ['#113374', '#f7b13c', 'stone'],
  welding: ['#36393b', '#f9cf1a', 'metal'],
};

export function appFrame(pathname: string | null | undefined): AppFrame {
  const slug = /^\/lenses\/([^/?#]+)/.exec(pathname ?? '')?.[1];
  if (!slug) return HOME_FRAME;
  const app = parentApp(slug)?.id ?? slug;
  const own = FRAMES[slug] ?? FRAMES[app];
  if (own) return { base: own[0], accent: own[1], grain: own[2] };
  const hue = APP_ICONS[app]?.[1];
  return hue === undefined ? HOME_FRAME : { base: tone(0.265, 0.045, hue), accent: tone(0.8, 0.11, hue), grain: 'plain' };
}

/** What a bar needs to wear the frame: spread it beside `styles.frame` from Frame.module.css. */
export function frameProps(pathname: string | null | undefined) {
  const { base, accent, grain } = appFrame(pathname);
  return { 'data-grain': grain, style: { backgroundColor: base, '--material': base, '--inlay': accent } as CSSProperties };
}
