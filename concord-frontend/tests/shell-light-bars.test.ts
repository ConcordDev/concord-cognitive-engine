// The rail, the top bar and the phone bar are dark in both themes, so the
// light theme's text invert must not reach them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');
const css = read('app/globals.css');
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const BAR = '#110e21'; // rgb(12 9 28 / 0.98) over white
const contrast = (hex: string) => (lum(hex) + 0.05) / (lum(BAR) + 0.05);

describe('the shared bars in light mode', () => {
  it.each(['Topbar.tsx', 'Rail.tsx', 'MobileNav.tsx'])('%s is marked as a dark bar', (f) => {
    expect(read(`components/shell/${f}`)).toContain('className="shell-dark ');
  });

  it('every text colour the bars use reads at 4.5:1 or better', () => {
    const used = new Set<string>();
    for (const f of ['Topbar.tsx', 'Rail.tsx', 'RailAccount.tsx', 'MobileNav.tsx', 'SovereignHealthRibbon.tsx', 'topbar/LensTitle.tsx', 'topbar/NotificationBell.tsx', 'topbar/UserMenu.tsx']) {
      for (const m of read(`components/shell/${f}`).matchAll(/(?<![\w:-])text-(white|(?:zinc|gray)-\d+)(?![\w/])/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(4);
    for (const c of used) {
      const rule = css.match(new RegExp(`\\.light \\.shell-dark \\.text-${c}(?:,[^{]*)? \\{ color: (#[0-9a-f]{6})`));
      expect(rule, `no dark-bar rule for text-${c}`).toBeTruthy();
      expect(contrast(rule![1]), `text-${c}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
