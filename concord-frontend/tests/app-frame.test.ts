// The bars wear each app's material. Whatever the app, their pale text must stay easy to read.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { appFrame, frameProps, HOME_FRAME } from '@/lib/shell/app-frame';
import { SHELF } from '@/lib/shell/shelf';

const rgb = (c: string) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/[\d.]+/g)!.slice(0, 3).map(Number));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const lit = (c: string) => rgb(c).map((v) => v + (255 - v) * 0.1); // light from above plus grain
const apps = [...SHELF.map((a) => a.id), 'welding'];
const tokens = Object.fromEntries(Array.from(
  readFileSync(resolve('app/globals.css'), 'utf8').matchAll(/--os-([\w-]+): (#[\da-f]+);/gi),
  ([, name, color]) => [name, rgb(color)],
));

describe('the frame round each app', () => {
  it.each(apps)('%s: both muted and accent text read at 4.5:1 on the lit frame', (id) => {
    const { base, accent } = appFrame(`/lenses/${id}`);
    expect(contrast(rgb('#d0d2d9'), lit(base))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(accent), lit(base))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokens['on-brand'], rgb(accent))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['base', 'surface', 'raised', 'overlay'])('checks text and field edges on %s', (level) => {
    for (const ink of ['ink', 'muted', 'brand']) {
      expect(contrast(tokens[ink], tokens[level])).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(tokens['control-edge'], tokens[level])).toBeGreaterThanOrEqual(3);
  });

  it('gives no two redesigned apps the same material', () => {
    const own = apps.map((id) => appFrame(`/lenses/${id}`).base).filter((b) => b.startsWith('#') && b !== HOME_FRAME.base);
    expect(own.length).toBeGreaterThan(40);
    expect(new Set(own).size).toBe(own.length);
  });

  it('follows a page to its app, and leaves Home and Settings as Concord', () => {
    expect(appFrame('/lenses/finance/budgets')).toEqual(appFrame('/lenses/finance'));
    for (const path of ['/hub', '/settings', '', null, '/lenses/no-such-app']) expect(appFrame(path)).toEqual(HOME_FRAME);
    expect(frameProps('/lenses/finance')).toMatchObject({ 'data-grain': 'wood', style: { backgroundColor: '#3a2314' } });
  });
});
