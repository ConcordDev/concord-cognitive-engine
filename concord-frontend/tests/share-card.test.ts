// Sharing a link: every app has its own true-to-itself line and picture, and the page says so.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => ({ path: null as string | null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(asked.path ? { 'x-concord-path': asked.path } : {}) }));
vi.mock('@/components/Providers', () => ({ Providers: () => null }));
vi.mock('@/lib/guest', () => ({ GuestProvider: () => null, GuestAuthProvider: () => null }));
const drawn = vi.hoisted(() => [] as { element: unknown; options: { width: number; height: number; fonts?: unknown[] } }[]);
vi.mock('next/og', () => ({ ImageResponse: class extends Response { constructor(element: unknown, options: never) { super('png'); drawn.push({ element, options }); } } }));

import { generateMetadata } from '@/components/shell/AppRootLayout';
import { GET } from '@/app/card/[app]/route';
import sitemap from '@/app/sitemap';
import { APP_LINES, appAt } from '@/lib/shell/app-lines';
import { APP_ICONS } from '@/lib/shell/app-icons';
import { SYMBOLS } from '@/lib/shell/app-symbols.generated';
import { tone } from '@/lib/shell/tone';
import { SHELF, getShelfApp } from '@/lib/shell/shelf';

const card = (name: string) => GET(new Request('http://x/'), { params: Promise.resolve({ app: name }) });
beforeEach(() => { asked.path = null; drawn.length = 0; });

describe('what an app says about itself', () => {
  it('has one sentence for every app and none left over', () => {
    expect(Object.keys(APP_LINES).sort()).toEqual(SHELF.map((a) => a.id).sort());
    expect(new Set(Object.values(APP_LINES)).size).toBe(SHELF.length);
    for (const [id, line] of Object.entries(APP_LINES)) {
      expect(line.length, id).toBeLessThanOrEqual(84);
      expect(line, id).toMatch(/^[A-Z].*[.]$/);
    }
  });
  it('promises no buying, selling or advice where that is off', () => {
    for (const id of ['marketplace', 'finance', 'accounting', 'insurance', 'realestate', 'marketing', 'crypto', 'bounties']) expect(APP_LINES[id], id).not.toMatch(/\b(buy|sell|pay|paid out|earn|invest|advice|quote)\b/i);
  });
});

describe('a shared link', () => {
  it('is named, described and pictured as the app it opens', async () => {
    asked.path = '/lenses/trades';
    const meta = await generateMetadata();
    expect(meta).toMatchObject({ title: { default: 'Trades | Concord OS' }, description: APP_LINES.trades, openGraph: { title: 'Trades on Concord', url: '/lenses/trades', images: [{ url: '/card/trades.jpg' }] }, twitter: { card: 'summary_large_image' } });
    expect(meta.metadataBase).toBeTruthy();
  });
  it('gives an older address, or a page inside an app, to the app it belongs to', () => {
    expect([appAt('/lenses/welding')?.id, appAt('/lenses/sports/soccer')?.id, appAt('/lenses/settings'), appAt('/about'), appAt(null)]).toEqual(['trades', 'sports', undefined, undefined, undefined]);
  });
  it('is Concord itself everywhere else', async () => {
    asked.path = '/about';
    expect(await generateMetadata()).toMatchObject({ openGraph: { images: [{ url: '/card/concord.jpg' }] }, twitter: { images: ['/card/concord.jpg'] } });
  });
  it('never points at a picture that is not there', () => {
    // public/og-image.png was never made, so a page naming it shared with no picture.
    let found = '';
    try { found = execFileSync('grep', ['-rln', '--include=*.tsx', '--include=*.ts', "'/og-image.png'", 'app', 'lib'], { encoding: 'utf8' }); } catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
    expect(found.trim()).toBe('');
  });
  it('lists every app for search engines, and no operator pages', () => {
    const urls = sitemap().map((e) => e.url.replace(/^https?:\/\/[^/]+/, ''));
    for (const app of SHELF) if (!app.inside) expect(urls).toContain(`/lenses/${app.id}`);
    expect(urls).not.toContain('/lenses/admin');
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe('the picture', () => {
  it('is the icon beside the real screen, the icon alone before there is one, and Concord’s own', async () => {
    expect((await card('trades.jpg')).status).toBe(200);
    expect((await card('mining.jpg')).status).toBe(200);
    expect((await card('nope.jpg')).status).toBe(404);
    expect((await card('concord.jpg')).status).toBe(200);
    expect(drawn.map((d) => [d.options.width, d.options.height, d.options.fonts?.length])).toEqual(Array(3).fill([1200, 630, 2]));
    const [photographed, waiting, own] = drawn.map((d) => JSON.stringify(d.element));
    expect(photographed).toContain('data:image/jpeg;base64,'); expect(waiting).not.toContain('data:image/jpeg');
    expect(photographed).toContain(APP_LINES.trades); expect(own).toContain('Free, no ads');
    expect((await card('nothing.jpg')).status).toBe(404);
    expect(getShelfApp('nothing')).toBeUndefined();
  });
  it('has a photograph for every app with sample work, and none for an app that isn’t on the shelf', async () => {
    const { SAMPLES } = await import('../scripts/app-screen-samples.mjs');
    const photos = readdirSync('public/app-screens').map((f) => f.replace('.webp', ''));
    expect(Object.keys(SAMPLES).filter((id) => !photos.includes(id))).toEqual([]);
    expect(photos.filter((id) => id !== 'concord' && !getShelfApp(id))).toEqual([]);
  });
  it('uses the symbol and hue the app has everywhere else', () => {
    expect(Object.fromEntries(Object.entries(SYMBOLS).map(([id, s]) => [id, s.hue]))).toEqual(Object.fromEntries(Object.entries(APP_ICONS).map(([id, [, hue]]) => [id, hue])));
    expect(execFileSync('node', [join(process.cwd(), 'scripts/generate-app-symbols.mjs'), '--check']).toString()).toMatch(/83 symbols/);
  });
  it('mixes the same colours the site does', () => {
    expect(tone(1, 0, 0)).toBe('rgba(255, 255, 255, 1)');
    expect(tone(0.628, 0.2577, 29.23, 0.5)).toMatch(/^rgba\(25[45], [0-3], [0-3], 0\.5\)$/);
  });
  it('ships with the licence its letters need', () => { expect(readFileSync('public/fonts/OFL.txt', 'utf8')).toMatch(/SIL Open Font License/i); });
});
