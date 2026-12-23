import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getLensManifest } from '@/lib/lenses/manifest';
import { jobboxSkin } from '@/components/lens/skins/jobbox';
import { marginSkin } from '@/components/lens/skins/margin';
import { passbookSkin } from '@/components/lens/skins/passbook';
import { platformSkin } from '@/components/lens/skins/platform';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const LOOKS = [
  { name: 'platform', home: 'components/fitness/FitnessApp.tsx' },
  { name: 'margin', home: 'app/lenses/research/page.tsx' },
  { name: 'passbook', home: 'app/lenses/finance/page.tsx' },
  { name: 'jobbox', home: 'app/lenses/welding/page.tsx' },
];

function lum(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** One token set per theme block (light first, dark second when there is one). */
function themes(css: string) {
  return css.split('@media (prefers-color-scheme: dark)').map((part) =>
    Object.fromEntries([...part.matchAll(/--sk-([a-z0-9-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]])),
  );
}

describe('lens looks', () => {
  it.each(LOOKS)('$name is readable in every theme', ({ name }) => {
    for (const t of themes(read(`components/lens/skins/${name}.css`))) {
      for (const ink of ['text', 'muted', 'accent-text', 'good', 'warn', 'bad']) {
        for (const paper of ['ground', 'card', 'card-2']) {
          expect(contrast(t[ink], t[paper]), `${ink} on ${paper}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(t['on-accent'], t.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(LOOKS)('$name is worn by its lens', ({ name, home }) => {
    expect(read(home)).toContain(`className={${name}Skin}`);
  });

  it('puts on its own class and no other look\'s', () => {
    const skins: Record<string, string> = { jobbox: jobboxSkin, margin: marginSkin, passbook: passbookSkin, platform: platformSkin };
    for (const { name } of LOOKS) {
      const classes = skins[name].split(' ');
      expect(classes).toContain('lens-skin');
      expect(classes.filter((c) => c.startsWith('skin-'))).toEqual([`skin-${name}`]);
      expect(classes).not.toContain('undefined');
      // Every face the class loads is one the stylesheet really uses.
      for (const v of classes.filter((c) => c.startsWith('--'))) expect(read(`components/lens/skins/${name}.css`)).toContain(`var(${v}`);
    }
  });

  it('gives every lens its own ground, action colour and fonts', () => {
    const css = LOOKS.map(({ name }) => read(`components/lens/skins/${name}.css`));
    const grounds = css.map((c) => themes(c)[0].ground);
    const accents = css.map((c) => themes(c)[0].accent);
    const fonts = css.map((c) => c.match(/--sk-display:.*'([^']+)'/)?.[1]);
    for (const set of [grounds, accents, fonts]) expect(new Set(set).size).toBe(LOOKS.length);
  });

  it('does not call a welder\'s own records simulated', () => {
    expect(getLensManifest('welding')?.dataTier).toBe('REAL_FREE');
  });
});
