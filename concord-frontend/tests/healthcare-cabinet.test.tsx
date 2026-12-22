// The Medicine Cabinet identity: AA contrast in both themes, the bottle moves only after the server confirms a dose.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let doseOk = true;
let taken = false;
vi.mock('@/lib/api/client', () => {
  const run = async (domain: string, action: string) => {
    if (action === 'people-list') return { data: { ok: true, result: { people: [{ id: 'p1', kind: 'self', displayName: 'Me' }] } } };
    if (action === 'today-doses') return { data: { ok: true, result: { doses: [{ medId: 'm1', medName: 'Lisinopril', time: '08:00', doseAmount: '10 mg', status: taken ? 'taken' : 'pending' }] } } };
    if (action === 'dose-log') { if (doseOk) taken = true; } if (action === 'dose-log') return doseOk ? { data: { ok: true, result: { dose: { id: 'd1' } } } } : { data: { ok: false, error: 'Server busy' } };
    if (domain === 'pharmacy' && action === 'med-list') return { data: { ok: true, result: { medications: [] } } };
    return { data: { ok: true, result: {} } };
  };
  return { lensRun: vi.fn((a: unknown, b?: string, c?: unknown) => (typeof a === 'string' ? run(a, b as string) : run((a as { domain: string }).domain, (a as { action: string }).action))) };
});
import { MyHealth } from '@/components/healthcare/MyHealth';

const css = readFileSync(join(__dirname, '../components/healthcare/cabinet/cabinet.css'), 'utf8');
const block = (re: RegExp) => re.exec(css)![0];
const light = block(/\[data-lens-theme="healthcare"\] \{[\s\S]*?\n\}/);
const dark = block(/prefers-color-scheme: dark\) \{[\s\S]*?\n  \}\n\}/);
const tok = (src: string, n: string) => new RegExp(`--cb-${n}:\\s*(#[0-9a-f]{6})`, 'i').exec(src)![1];
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('Medicine Cabinet', () => {
  beforeEach(() => { doseOk = true; taken = false; });

  for (const [name, src] of [['light', light], ['dark', dark]] as const) {
    it(`${name} theme text and safety colours clear WCAG AA on their grounds`, () => {
      for (const bg of ['bg', 'card', 'card-2']) {
        expect(ratio(tok(src, 'text'), tok(src, bg))).toBeGreaterThanOrEqual(4.5);
        expect(ratio(tok(src, 'muted'), tok(src, bg))).toBeGreaterThanOrEqual(4.5);
        expect(ratio(tok(src, 'amber-text'), tok(src, bg))).toBeGreaterThanOrEqual(4.5);
        expect(ratio(tok(src, 'taken'), tok(src, bg))).toBeGreaterThanOrEqual(4.5);
      }
      expect(ratio(tok(src, 'review'), tok(src, 'review-bg'))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tok(src, 'danger'), tok(src, 'danger-bg'))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tok(src, 'on-amber'), tok(src, 'amber'))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('green exists only as the "Taken" token; review and danger never use it', () => {
    expect(css.match(/--cb-taken/g)!.length).toBeGreaterThanOrEqual(2);
    expect(css).not.toMatch(/(review|danger)[^;]*#1f7a4d/i);
    expect(css).not.toMatch(/emerald|#86efac/i);
  });

  it('honours reduced motion: no tip, the tick just appears', () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.cb-bottle\[data-play="true"\] \.cb-bottle-body \{ animation: none/);
    expect(css).toMatch(/\.cb-pill \{ animation: none; opacity: 1/);
  });

  it('the bottle plays only after the server confirms the dose', async () => {
    const { container } = render(<MyHealth onOpenChart={() => {}} />);
    expect(container.querySelector('.cb-bottle')).toBeNull();
    fireEvent.click(await screen.findByText('Take'));
    await waitFor(() => expect(container.querySelector('.cb-bottle')).not.toBeNull());
    expect(container.querySelector('.cb-bottle')!.getAttribute('data-play')).toBe('true');
  });

  it('a failed save shows the error, shakes the row and never shows Taken', async () => {
    doseOk = false;
    const { container } = render(<MyHealth onOpenChart={() => {}} />);
    fireEvent.click(await screen.findByText('Take'));
    expect(await screen.findByText('Server busy')).toBeTruthy();
    expect(container.querySelector('.cb-shake')).not.toBeNull();
    expect(container.querySelector('.cb-bottle')).toBeNull();
    expect(screen.queryByText('Taken')).toBeNull();
  });
});
