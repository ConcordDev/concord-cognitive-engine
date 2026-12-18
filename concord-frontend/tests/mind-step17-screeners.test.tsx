// Mind step 17: screeners UI — all questions needed, item 9 opens the crisis card.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const scored: any[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, action: string, input: any) => {
    if (action === 'screener-items' && !input.id) return { data: { ok: true, result: { screeners: [{ id: 'phq9', name: 'PHQ-9', about: 'Mood' }] } } };
    if (action === 'screener-items') return { data: { ok: true, result: { id: 'phq9', name: 'PHQ-9', prompt: 'Over the last 2 weeks…',
      items: Array.from({ length: 9 }, (_, i) => `Item ${i + 1}`),
      options: [0, 1, 2, 3].map((v) => ({ value: v, label: `Opt${v}` })) } } };
    if (action === 'screener-score') { scored.push(input); return { data: { ok: true, result: { entry: { score: input.answers.reduce((a: number, b: number) => a + b, 0), band: 'Mild', max: 27, date: '2026-12-01' }, riskFlag: input.answers[8] > 0 } } }; }
    if (action === 'screener-history') return { data: { ok: true, result: { entries: [] } } };
    if (action === 'crisis-hotlines') return { data: { ok: true, result: { hotlines: { primary: { name: 'Line', phone: '988' } } } } };
    if (action === 'safety-plan-get') return { data: { ok: true, result: { plan: null, sections: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { ScreenersPanel } from '@/components/mind/ScreenersPanel';

const answerAll = (item9: string) => {
  for (let i = 0; i < 9; i++) {
    const radios = document.getElementsByName(`q${i}`);
    fireEvent.click(radios[i === 8 ? Number(item9) : 0]);
  }
};

describe('Mind step 17 — screeners', () => {
  beforeEach(() => { scored.length = 0; });

  it('will not score until every question is answered', async () => {
    render(<ScreenersPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /PHQ-9/ }));
    await screen.findByText('1. Item 1');
    fireEvent.click(screen.getByRole('button', { name: /see my score/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/every question/);
    expect(scored.length).toBe(0);
  });

  it('item 9 at zero shows the score and no crisis card', async () => {
    render(<ScreenersPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /PHQ-9/ }));
    await screen.findByText('1. Item 1');
    answerAll('0');
    fireEvent.click(screen.getByRole('button', { name: /see my score/i }));
    await screen.findByRole('status');
    expect(screen.getByText(/not a diagnosis/i)).toBeTruthy();
    expect(screen.queryByText(/things are really hard/i)).toBeNull();
  });

  it('item 9 above zero opens the crisis card', async () => {
    render(<ScreenersPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /PHQ-9/ }));
    await screen.findByText('1. Item 1');
    answerAll('1');
    fireEvent.click(screen.getByRole('button', { name: /see my score/i }));
    await waitFor(() => expect(screen.getByText(/things are really hard/i)).toBeTruthy());
    expect(scored[0].answers[8]).toBe(1);
  });
});
