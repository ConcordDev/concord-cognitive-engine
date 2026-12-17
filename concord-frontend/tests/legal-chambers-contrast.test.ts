import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseColor } from '@/lib/lens-kit/contrast';

const css = readFileSync(join(__dirname, '../components/legal/chambers/chambers.css'), 'utf8');
const rgb = (v: string) => parseColor(v)!;

describe('Chambers paper remap: every text colour reads at 4.5:1 on paper and on inset wells', () => {
  const surfaces = { paper: '#FBFBF8', sunk: '#F1F1EC' };
  const text: Record<string, string> = {
    ink: '#16161A', secondary: '#5F6B7A', warn: '#93370d', ok: '#067647', danger: '#b42318', info: '#1d4f91',
  };
  for (const [sName, sv] of Object.entries(surfaces)) {
    for (const [tName, tv] of Object.entries(text)) {
      it(`${tName} on ${sName}`, () => {
        expect(contrastRatio(rgb(tv), rgb(sv))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  it('silk text on the pink action colour', () => {
    expect(contrastRatio(rgb('#16161A'), rgb('#D46A86'))).toBeGreaterThanOrEqual(4.5);
  });
  it('the remap declares the tokens it relies on', () => {
    for (const t of ['--ch-warn: #93370d', '--ch-ok: #067647', '--ch-danger: #b42318', '--ch-paper-sunk: #F1F1EC']) expect(css).toContain(t);
  });
});

describe('every dark-theme text class the Chambers panels use is remapped', () => {
  const used = [
    'text-white', 'text-gray-200', 'text-gray-300', 'text-gray-400', 'text-gray-500', 'text-zinc-400', 'text-lattice-muted',
    'text-amber-200', 'text-amber-300', 'text-amber-400', 'text-yellow-300', 'text-emerald-300', 'text-rose-300', 'text-rose-400',
    'text-neon-cyan', 'text-neon-green', 'text-cyan-300', 'bg-lattice-deep', 'bg-lattice-surface', 'border-lattice-border', 'border-white\\/10',
  ];
  for (const c of used) it(c, () => expect(css).toContain(`.${c}`));
});
