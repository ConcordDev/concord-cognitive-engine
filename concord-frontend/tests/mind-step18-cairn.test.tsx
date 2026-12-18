// Mind step 18: the Cairn identity — stones from the server count, honest empty state, AA contrast.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let days: number | null = 3;
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => (days == null ? { data: { ok: false } } : { data: { ok: true, result: { daysShowedUp: days } } })),
}));
import { Cairn } from '@/components/mind/cairn/Cairn';

const css = readFileSync(join(__dirname, '../components/mind/cairn/cairn.css'), 'utf8');
const tok = (n: string) => new RegExp(`--cn-${n}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)![1];
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('Mind step 18 — The Cairn', () => {
  it('sets one stone per day showed up', async () => {
    days = 3;
    const { container } = render(<Cairn />);
    await screen.findByText(/you showed up/);
    expect(container.querySelectorAll('.cn-stone').length).toBe(3);
  });
  it('says so plainly when there is nothing yet, and hides itself on failure', async () => {
    days = 0;
    const { unmount } = render(<Cairn />);
    await screen.findByText(/first check-in sets the first stone/);
    unmount();
    days = null;
    const { container } = render(<Cairn />);
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector('.cn-stone')).toBeNull();
    expect(container.textContent).toBe('');
  });
  it('colour tokens clear WCAG AA (4.5:1) for text and the action', () => {
    for (const bg of ['bg', 'surface', 'surface-2']) {
      expect(ratio(tok('text'), tok(bg))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tok('muted'), tok(bg))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tok('sage'), tok(bg))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tok('alert'), tok(bg))).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(tok('on-apricot'), tok('apricot'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tok('apricot'), tok('bg'))).toBeGreaterThanOrEqual(3);
  });
  it('honours reduced motion', () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.cn-stone \{ animation: none/);
  });
});
