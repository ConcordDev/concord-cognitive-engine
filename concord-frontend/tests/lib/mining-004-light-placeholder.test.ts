/**
 * FIX-mining-004 — light-theme placeholder contrast (dossier 8258).
 *
 * Live premise (Tester, 2026-12-08, light theme): light surfaces pass
 * (page #fafafa, sidebar #ffffff), but placeholder contrast fails:
 *   - command-palette (Cmd-K) search placeholder "Search lenses...":
 *     #9ca3af on #ffffff = 2.54:1 (clean measurement, 376 text pixels;
 *     consistent with the filed 2.35:1)
 *   - Mining add-site form placeholders ("Site name", "commodity",
 *     "tonnes"): glyph-core ~#7a7375, ~4.43:1 / ~4.16:1 — marginally
 *     below 4.5:1, and they use the theme token placeholder:text-lattice-text/70,
 *     whose light value is a token question, not this ticket's cure.
 *
 * Root cause: the command-palette input uses Tailwind's modern variant
 * syntax `placeholder:text-gray-400`, which compiles to
 * `.placeholder\:text-gray-400::placeholder`. The light-theme remap in
 * app/globals.css covers only the OLD syntax (.placeholder-gray-400,
 * .placeholder-zinc-400, ...) — there is not one `placeholder:text-*`
 * variant rule in the file, so the variant keeps its literal dark-theme
 * value (#9ca3af) on the light page. The same miss hits the other
 * failing literal variants: zinc-400 (#a1a1aa, 2.46:1), slate-400
 * (#94a3b8, ~2.9:1), rose-400 (#fb7185, ~2.6:1). Variants that already
 * pass (zinc-600, gray-600, gray-500, zinc-500, slate-600, gray-700),
 * theme tokens (lattice-*, --nb-faint) and dark-island whites are left
 * alone.
 *
 * These pins read app/globals.css the way the browser cascade does and
 * compute WCAG ratios — no guessing, no pixels. Each pin FAILS on the
 * pre-fix file (no variant rule) and PASSES on the cured values.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { contrastRatio } from '@/lib/social/contrast';

const root = resolve(__dirname, '../..');
const css = readFileSync(resolve(root, 'app/globals.css'), 'utf8');

/**
 * First `[data-theme="light"] .placeholder\:text-<variant>::placeholder
 * { color: #...; }` value in the file.
 */
function lightPlaceholderVariantColor(variant: string): string {
  const match = new RegExp(
    `\\[data-theme="light"\\] \\.placeholder\\\\:text-${variant}::placeholder[^}]*?color:\\s*(#[0-9a-f]{6})`,
    'i',
  ).exec(css);
  if (!match) throw new Error(`no light-theme placeholder-variant rule for text-${variant}`);
  return match[1].toLowerCase();
}

describe('FIX-mining-004 light-theme placeholder contrast', () => {
  it('light-theme gray-400 placeholder variant clears AA (command-palette search)', () => {
    // CommandPalette search input uses placeholder:text-gray-400; in light
    // theme it rendered the literal #9ca3af on #ffffff = 2.54:1.
    const text = lightPlaceholderVariantColor('gray-400');
    const ratio = contrastRatio(text, '#ffffff');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme zinc-400 placeholder variant clears AA (same defect class)', () => {
    // placeholder:text-zinc-400 (47 usages) keeps literal #a1a1aa on the
    // light page = 2.46:1 — the same un-remapped variant miss.
    const text = lightPlaceholderVariantColor('zinc-400');
    const ratio = contrastRatio(text, '#fafafa');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme slate-400 placeholder variant clears AA (same defect class)', () => {
    // placeholder:text-slate-400 (9 usages) keeps literal #94a3b8 on the
    // light page, ~2.9:1 — the same un-remapped variant miss.
    const text = lightPlaceholderVariantColor('slate-400');
    const ratio = contrastRatio(text, '#fafafa');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme rose-400 placeholder variant clears AA (accent, same miss)', () => {
    // placeholder:text-rose-400 (4 usages) keeps literal #fb7185 on the
    // light page, ~2.6:1 — the same un-remapped variant miss. The value
    // follows the FIX-self-012 accent pattern (rose-400 -> rose-800).
    const text = lightPlaceholderVariantColor('rose-400');
    const ratio = contrastRatio(text, '#fafafa');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('bg-black islands keep the literal placeholder color in light theme', () => {
    // The variants above are darkened for light surfaces; on a bg-black
    // island in light theme the literal pale value must stay, or the
    // placeholder would read ~2.9:1 on near-black. One guard per variant.
    for (const variant of ['gray-400', 'zinc-400', 'slate-400', 'rose-400']) {
      const guard = new RegExp(
        `\\[data-theme="light"\\] \\.bg-black \\.placeholder\\\\:text-${variant}::placeholder`,
        'i',
      );
      expect(guard.test(css)).toBe(true);
    }
  });
});
