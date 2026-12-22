// Mind step 18: the Cairn identity — stones from the server count, honest empty state, AA contrast.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Day = { date: string; showedUp: boolean; kinds: string[]; mood: number | null };
let recent: Day[] | null = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => (recent == null ? { data: { ok: false } } : { data: { ok: true, result: { recentDays: recent } } })),
}));
import { CairnScene } from '@/components/mind/cairn/CairnScene';
const day = (n: number, showedUp: boolean, mood: number | null, kinds: string[] = showedUp ? ['checkin'] : []): Day => ({ date: new Date(Date.UTC(2026, 10, n)).toISOString().slice(0, 10), showedUp, kinds, mood });

const css = readFileSync(join(__dirname, '../components/mind/cairn/cairn.css'), 'utf8');
const sceneCss = readFileSync(join(__dirname, '../components/mind/cairn/scene.css'), 'utf8');
const tok = (n: string) => new RegExp(`--cn-${n}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)![1];
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('Mind step 18 — The Cairn', () => {
  it('sets one stone for each day you showed up and none for a quiet day', async () => {
    recent = [day(1, true, 4), day(2, false, null), day(3, true, null, ['practice']), day(4, true, 2)];
    const { container } = render(<CairnScene />);
    await screen.findByText(/you showed up/);
    expect(container.querySelectorAll('.cs-cairn .cs-stone').length).toBe(3);
    expect(container.querySelectorAll('[role="button"].cs-stone, g.cs-stone[role="button"]').length).toBe(3); // one set of controls, no decorative copy
    expect(container.textContent).toMatch(/3\s*days you showed up/);
  });
  it('a stone says how that day felt only when there was a check-in, and tapping it tells the day', async () => {
    recent = [day(1, true, 4), day(3, true, null, ['practice'])];
    render(<CairnScene />);
    await screen.findByText(/you showed up/);
    const stones = screen.getAllByRole('button', { name: /Nov/ });
    expect(stones[0].getAttribute('aria-label')).toMatch(/felt good/);
    expect(stones[1].getAttribute('aria-label')).not.toMatch(/felt/); // a sit with no check-in: no mood invented
    fireEvent.click(stones[1]);
    expect(await screen.findByText(/no check-in/)).toBeTruthy();
    expect(screen.getByText(/a sit/)).toBeTruthy();
  });
  it('says so plainly when there is nothing yet, and hides itself on failure', async () => {
    recent = [day(1, false, null)];
    const { unmount } = render(<CairnScene />);
    await screen.findByText(/first check-in sets the first stone/);
    unmount();
    recent = null;
    const { container } = render(<CairnScene />);
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector('.cs-stone')).toBeNull();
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
    expect(sceneCss).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.cs-mist-a[\s\S]*animation: none/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
  });
});
