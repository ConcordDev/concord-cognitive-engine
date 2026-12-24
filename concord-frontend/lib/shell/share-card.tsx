/**
 * The picture shown when a link to Concord is shared: the app's own icon, name
 * and line beside a photograph of its real screen, taken by
 * scripts/capture-app-screens.mjs. An app that hasn't been photographed yet
 * shows its icon large instead.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { createElement } from 'react';
import { SYMBOLS, type SymbolNode } from './app-symbols.generated';
import { APP_LINES, SITE_LINE } from './app-lines';
import type { ShelfApp } from './shelf';

export const CARD = { width: 1200, height: 630 };
const ALL = { top: 0, left: 0, ...CARD };
const file = (path: string) => readFile(join(process.cwd(), 'public', path));

/** The picture library can't read oklch, which every app's hue is written in. */
export function tone(l: number, c: number, hue: number, alpha = 1) {
  const h = (hue * Math.PI) / 180, a = c * Math.cos(h), b = c * Math.sin(h);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S]
    .map((v) => Math.min(1, Math.max(0, v))).map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
  return `rgba(${rgb.join(', ')}, ${alpha})`;
}

/** The apps whose icon is a sculpted picture; every other icon is its symbol on a lit tile. */
const SCULPTED = new Set(['conkay', 'research', 'studio', 'music', 'creative-writing', 'projects', 'sports']);

/** A picture from public/ as something the picture library can draw (it can't read webp), or null. */
async function picture(path: string, width: number, height: number, format: 'jpeg' | 'png') {
  try {
    const { default: sharp } = await import('sharp');
    return `data:image/${format};base64,${(await sharp(await file(path)).resize(width, height, { position: 'top' })[format](format === 'jpeg' ? { quality: 90 } : {}).toBuffer()).toString('base64')}`;
  } catch { return null; }
}
async function fonts() {
  try {
    const [regular, bold] = await Promise.all([file('fonts/DMSans-Regular.ttf'), file('fonts/DMSans-Bold.ttf')]);
    return [{ name: 'DM Sans', data: regular, weight: 400 as const }, { name: 'DM Sans', data: bold, weight: 700 as const }];
  } catch { return undefined; }
}

const Glyph = ({ nodes, size, color, stroke }: { nodes: SymbolNode[]; size: number; color: string; stroke: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
    {nodes.map(([tag, attrs], i) => createElement(tag, { ...attrs, key: i }))}
  </svg>
);

/** The app's icon as it looks in Concord. */
function Icon({ src, symbol, hue, size }: { src: string | null; symbol?: { nodes: SymbolNode[] }; hue: number; size: number }) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn into a picture, never put on a page
  if (src) return <img src={src} width={size} height={size} style={{ borderRadius: size * 0.24 }} />;
  return (
    <div style={{ display: 'flex', width: size, height: size, borderRadius: size * 0.24, alignItems: 'center', justifyContent: 'center', backgroundImage: `linear-gradient(165deg, ${tone(0.72, 0.13, hue)} 0%, ${tone(0.6, 0.15, hue)} 22%, ${tone(0.4, 0.13, hue)} 62%, ${tone(0.29, 0.09, hue)} 100%)`, border: `1px solid ${tone(0.95, 0.03, hue, 0.3)}`, boxShadow: `0 ${size * 0.09}px ${size * 0.24}px ${tone(0.06, 0.02, hue, 0.6)}` }}>
      <Glyph nodes={symbol?.nodes ?? ORBIT} size={size * 0.58} color="#ffffff" stroke={symbol ? 1.9 : 1.4} />
    </div>
  );
}

const SCREEN = { width: 1010, height: 616 };

/** The card for one app, or for Concord itself. */
export async function shareCard(app?: ShelfApp) {
  const id = app?.id ?? 'concord', symbol = app && SYMBOLS[app.id], hue = symbol?.hue ?? 255;
  const [screen, sculpted, faces] = await Promise.all([
    picture(`app-screens/${id}.webp`, SCREEN.width, SCREEN.height, 'jpeg'),
    app ? (SCULPTED.has(id) ? picture(`orrery/${id}-icon.webp`, 300, 300, 'png') : null) : picture('icons/icon-512x512.png', 300, 300, 'png'),
    fonts(),
  ]);
  const name = app?.name ?? 'Concord', line = app ? APP_LINES[app.id] : SITE_LINE, longest = Math.max(...name.split(' ').map((w) => w.length));
  const size = longest > 11 ? 52 : longest > 9 ? 60 : 72;
  const icon = (px: number) => <Icon src={sculpted} symbol={symbol} hue={hue} size={px} />;
  return new ImageResponse(
    <div style={{ display: 'flex', position: 'relative', width: '100%', height: '100%', background: tone(0.17, 0.035, hue), color: '#f5f6f8', fontFamily: faces ? 'DM Sans' : undefined }}>
      <div style={{ display: 'flex', position: 'absolute', ...ALL, backgroundImage: `radial-gradient(circle at 30% 0%, ${tone(0.46, 0.13, hue, 0.8)} 0%, ${tone(0.28, 0.08, hue, 0.5)} 38%, ${tone(0.17, 0.035, hue, 0)} 74%)` }} />
      {screen ? (
        <div style={{ display: 'flex', position: 'absolute', left: 452, top: 58, width: SCREEN.width, height: SCREEN.height, borderRadius: 22, overflow: 'hidden', border: `2px solid ${tone(0.9, 0.05, hue, 0.4)}`, boxShadow: `0 30px 80px ${tone(0.05, 0.02, hue, 0.85)}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn into a picture, never put on a page */}
          <img src={screen} {...SCREEN} />
        </div>
      ) : <div style={{ display: 'flex', position: 'absolute', left: sculpted ? 800 : 760, top: sculpted ? 195 : 155 }}>{icon(sculpted ? 240 : 320)}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', position: 'relative', width: screen ? 452 : 700, height: '100%', padding: '58px 30px 50px 52px' }}>
        {screen && icon(112)}
        <div style={{ display: 'flex', fontSize: size, fontWeight: 700, letterSpacing: -2, lineHeight: 1.05, marginTop: screen ? 34 : 120 }}>{name}</div>
        <div style={{ display: 'flex', fontSize: 31, lineHeight: 1.32, color: '#e6e9ef', marginTop: 20 }}>{line}</div>
        <div style={{ display: 'flex', fontSize: 24, color: '#c3cad6', marginTop: 'auto' }}>{app ? 'concord-os.org. Free, no ads.' : 'concord-os.org'}</div>
      </div>
    </div>,
    { ...CARD, ...(faces ? { fonts: faces } : {}), headers: { 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' } }
  );
}
/** Concord's own: one centre, everything around it. */
const ORBIT: SymbolNode[] = [['circle', { cx: 12, cy: 12, r: 2.6 }], ['circle', { cx: 12, cy: 12, r: 9 }], ['circle', { cx: 18.4, cy: 5.6, r: 1.4, fill: '#ffffff' }], ['circle', { cx: 5.6, cy: 18.4, r: 1.4, fill: '#ffffff' }], ['circle', { cx: 5.6, cy: 5.6, r: 1.4, fill: '#ffffff' }]];
