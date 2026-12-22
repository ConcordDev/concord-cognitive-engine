import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('Home step 13 — Fridge Door tokens', () => {
  it('no zinc- or amber- classes under the Home components', () => {
    const dirs = ['household', 'home-improvement', 'parenting', 'diy'].map((d) => path.join(root, 'components', d));
    const bad: string[] = [];
    for (const f of dirs.flatMap((d) => walk(d))) {
      if (/(zinc|amber)-\d{2,3}/.test(fs.readFileSync(f, 'utf8'))) bad.push(path.relative(root, f));
    }
    expect(bad).toEqual([]);
  });

  it('palette is the dossier palette and contrast pairs clear AA', () => {
    const css = fs.readFileSync(path.join(root, 'components/household/door/door.css'), 'utf8');
    for (const hex of ['#CFE8DC', '#FBF6EA', '#1C1C1A', '#4F5A54', '#C8321F', '#1E6B45', '#8A5A00']) expect(css).toContain(hex);
    const lum = (h: string) => {
      const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    expect(ratio('#1C1C1A', '#FBF6EA')).toBeGreaterThan(15);
    expect(ratio('#1C1C1A', '#CFE8DC')).toBeGreaterThan(12);
    expect(ratio('#4F5A54', '#FBF6EA')).toBeGreaterThan(6.5);
    expect(ratio('#FFFFFF', '#C8321F')).toBeGreaterThan(5);
    expect(ratio('#1E6B45', '#FBF6EA')).toBeGreaterThan(5.5);
    expect(ratio('#8A5A00', '#FBF6EA')).toBeGreaterThan(5);
  });

  it('reduced motion disables the magnet slide', () => {
    const css = fs.readFileSync(path.join(root, 'components/household/door/door.css'), 'utf8');
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*animation: none/);
    expect(css).toMatch(/\.fd-magnet-done \{ animation: fd-slide 180ms/);
  });
});
