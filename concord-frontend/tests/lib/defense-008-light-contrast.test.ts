/**
 * FIX-defense-008 — light-theme secondary text contrast (dossier 5433).
 *
 * Live premise (Tester, 2026-12-08, light theme): the "surfaces are not
 * light" half does NOT reproduce — surfaces render light (#fafafa page).
 * The secondary-text half REPRODUCES:
 *   - "No brief open." description paragraph: #a1a1aa on #fafafa = 2.46:1
 *   - data-tier banner bold text: #065f46 on sage #97a8a4 = 3.09:1
 *     (confirms the filed 3.11:1 within 0.02)
 *   - data-tier banner regular text: ~#576e4e on #97a8a4 = 2.26:1
 *   - "Workspace" pill (DepthBadge, live tone): #fafafa on #657e78 = 4.18:1
 * Top-bar "Defense" label passes (4.63:1); no fix needed there.
 *
 * These pins read app/globals.css and the DepthBadge source the way the
 * browser cascade does and compute WCAG ratios — no guessing, no pixels.
 * Each pin FAILS on the pre-fix values and PASSES on the cured values.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { contrastRatio } from '@/lib/social/contrast';

const root = resolve(__dirname, '../..');
const css = readFileSync(resolve(root, 'app/globals.css'), 'utf8');
const badge = readFileSync(resolve(root, 'components/lens/DepthBadge.tsx'), 'utf8');

/** First `[data-theme="light"] <selector> { color: #...; }` value in the file. */
function lightTextColor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `\\[data-theme="light"\\] \\.${escaped}[,\\s{][^}]*?color:\\s*(#[0-9a-f]{6})`,
    'i',
  ).exec(css);
  if (!match) throw new Error(`no light-theme text rule for .${selector}`);
  return match[1].toLowerCase();
}

/** Composite a translucent hex over an opaque hex (Tailwind /40, /60, ...). */
function over(top: string, alpha: number, bottom: string): string {
  const t = [1, 3, 5].map((i) => parseInt(top.slice(i, i + 2), 16));
  const b = [1, 3, 5].map((i) => parseInt(bottom.slice(i, i + 2), 16));
  return `#${t.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
}

describe('FIX-defense-008 light-theme secondary text', () => {
  it('light-theme zinc-600 text clears AA on the light page (description paragraph)', () => {
    // DefenseWorkspace EmptyBrief paragraph uses text-zinc-600; in light
    // theme it rendered #a1a1aa on #fafafa = 2.46:1.
    const text = lightTextColor('text-zinc-600');
    const ratio = contrastRatio(text, '#fafafa');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme zinc-600 placeholder text clears AA (same rule family)', () => {
    // The placeholder-zinc-600 rule carried the same #a1a1aa value as the
    // paragraph text (2.46:1); it moves with the fix.
    const match = /\[data-theme="light"\] \.placeholder-zinc-600::placeholder[^}]*?color:\s*(#[0-9a-f]{6})/i.exec(css);
    if (!match) throw new Error('no light-theme placeholder rule for zinc-600');
    const ratio = contrastRatio(match[1].toLowerCase(), '#fafafa');
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme banner text clears AA on the banner sage (data-tier banner)', () => {
    // DepthTierBanner live tone: bg-emerald-950/40 (unflipped) over the
    // #fafafa page = #97a8a4; text is text-emerald-100, light #065f46 = 3.09:1.
    // A banner-specific light rule (if present) wins the cascade over the
    // global emerald-100 rule; otherwise the global rule governs.
    const bannerRule = /\.depth-tier-banner[^{]*\{[^}]*color:\s*(#[0-9a-f]{6})/i.exec(css);
    const text = bannerRule ? bannerRule[1].toLowerCase() : lightTextColor('text-emerald-100');
    const bg = over('#022c22', 0.4, '#fafafa');
    expect(bg).toBe('#97a8a4');
    const ratio = contrastRatio(text, bg);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it('light-theme Workspace pill clears AA (DepthBadge, live tone)', () => {
    // Pill bg is bg-emerald-950/60 (unflipped) over #fafafa = #657e78;
    // pill text measured white #fafafa = 4.18:1. The tone class carries the
    // opacity; the cure darkens the pill bg (higher opacity) so white clears.
    const tone = /live:\s*'bg-emerald-950\/(\d+)\s+text-emerald-200/.exec(badge);
    if (!tone) throw new Error('live DepthBadge tone class not found');
    const bg = over('#022c22', Number(tone[1]) / 100, '#fafafa');
    const ratio = contrastRatio('#fafafa', bg);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });
});
