#!/usr/bin/env node
/**
 * Photographs each finished app's real screen, for its share card.
 *
 *   node scripts/capture-app-screens.mjs [--base http://localhost:3000] [app …]
 *
 * Needs Playwright's Chromium (or CHROMIUM=/path/to/it) and Concord running, on a throwaway database: it signs up its own account
 * and fills it with the sample records in app-screen-samples.mjs, through the
 * same actions a person's clicks use. It photographs the app's own area only,
 * not the bars around it. Run it again for an app whenever its look changes.
 *
 * Writes public/app-screens/<app>.webp. With no app named it does every app in
 * app-screen-samples.mjs.
 */
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SAMPLES } from './app-screen-samples.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = createRequire('/')('playwright')); }

const args = process.argv.slice(2);
const flag = (name, otherwise) => { const i = args.indexOf(name); return i < 0 ? otherwise : args.splice(i, 2)[1]; };
const BASE = flag('--base', 'http://localhost:3000');
const out = join(dirname(fileURLToPath(import.meta.url)), '../public/app-screens');
const shelf = await readFile(join(out, '../../lib/shell/shelf.ts'), 'utf8');
const known = [...shelf.matchAll(/\bn: \d+, id: '([a-z0-9-]+)'(?:[^\n]*?inside: '([a-z0-9-]+)')?/g)].map((m) => ({ id: m[1], page: m[2] ?? m[1] }));
known.push({ id: 'concord' }); // Home, for links to Concord itself
const wanted = known.filter((a) => (args.length ? args : Object.keys(SAMPLES)).includes(a.id));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1344, height: 900 }, deviceScaleFactor: 1.25, timezoneId: 'America/Chicago', reducedMotion: 'reduce' });
// A plain first name reads better in a picture than a made-up handle, so take the first one free.
for (const name of ['robin', 'maya', 'theo', 'ines', 'joss', 'nadia', 'otis', 'freya', 'kofi', 'lena', `robin${Date.now().toString(36)}`]) {
  const made = await context.request.post(`${BASE}/api/auth/register`, { data: { username: name, password: 'Card-Picture-77x!', email: `${name}@example.com`, dateOfBirth: '1990-01-01' } });
  if (made.ok()) break;
}
await context.request.get(`${BASE}/api/auth/me`);
const post = async (path, data) => {
  const csrf = (await context.cookies(BASE)).find((c) => /csrf/i.test(c.name))?.value;
  const answer = await (await context.request.post(BASE + path, { data, headers: csrf ? { 'X-CSRF-Token': csrf } : {} })).json();
  if (!answer.ok || answer.result?.ok === false) console.log(`  ${path} ${data.domain ?? ''}.${data.name ?? data.type}: ${JSON.stringify(answer).slice(0, 200)}`);
  return answer;
};
const act = async (domain, name, input = {}) => { const { result } = await post('/api/lens/run', { domain, name, input }); return result?.result ?? result ?? {}; };
const keep = (domain, record) => post(`/api/lens/${domain}`, record);
await context.addInitScript(() => { localStorage.setItem('concord_entered', 'true'); localStorage.setItem('concord_cookie_consent', 'rejected'); });

async function shoot({ id, page: lens }) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  try {
    const sample = SAMPLES[id] ?? {};
    const seeded = await sample.fill?.(act, keep);
    await page.goto(BASE + (typeof sample.at === 'function' ? sample.at(seeded) : sample.at ?? `/lenses/${lens}`), { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByText('Loading Concord').waitFor({ state: 'hidden', timeout: 60000 });
    await page.waitForTimeout(sample.wait ?? 5000);
    await sample.go?.(page, seeded);
    await page.waitForTimeout(700);
    await page.addStyleTag({ content: 'nextjs-portal, button.fixed, [role="status"].fixed { display: none !important }' });
    const top = await page.evaluate(() => { const slot = document.querySelector('[data-lens-toolbar]') ?? document.querySelector('header[role=banner]'); return Math.round(slot?.getBoundingClientRect().bottom ?? 56); });
    const shot = await page.screenshot({ clip: { x: 64, y: top, width: 1280, height: Math.min(780, 900 - top) } });
    await sharp(shot).resize({ width: 1200 }).webp({ quality: 78 }).toFile(join(out, `${id}.webp`));
    console.log('ok', id, top);
  } catch (error) { console.log('MISSED', id, String(error).split('\n')[0]); }
  await page.close();
}
const line = [...wanted];
await Promise.all([1, 2].map(async () => { while (line.length) await shoot(line.shift()); }));
await browser.close();
