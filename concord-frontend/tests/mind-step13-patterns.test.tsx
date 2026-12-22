// Mind step 13: month calendar, tap a day, sentence-first patterns, quiet until 7 check-ins.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

let cal = { days: [] as { date: string; mood: number; count: number }[], loggedDays: 0 };
let corr: Record<string, unknown> = { correlations: [] };
const month = new Date().toISOString().slice(0, 7);

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string, p: Record<string, unknown>) => {
    if (a === 'mood-calendar') return { data: { ok: true, result: cal } };
    if (a === 'factor-correlations') return { data: { ok: true, result: corr } };
    if (a === 'sleep-vs-mood') return { data: { ok: true, result: { tooFewDays: true, daysCovered: 4, minDays: 10 } } };
    if (a === 'mood-day') return { data: { ok: true, result: { date: p.date, checkins: [{ id: 'c', mood: 4, label: 'good', feelings: ['calm'], factors: ['Sleep'], note: 'fine' }], sleep: [{ hoursSlept: 7, quality: 4 }], sits: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { PatternsPanel, sentenceFor } from '@/components/mind/PatternsPanel';

beforeEach(() => { cal = { days: [], loggedDays: 0 }; corr = { correlations: [] }; });

describe('patterns', () => {
  it('under 7 check-ins it only says when patterns will appear', async () => {
    cal = { days: [{ date: `${month}-01`, mood: 4, count: 1 }], loggedDays: 3 };
    render(<PatternsPanel />);
    expect(await screen.findByText(/Patterns appear after 7 check-ins. You have 3/)).toBeTruthy();
    expect(screen.queryByText(/On days you tagged/)).toBeNull();
  });
  it('at 7 check-ins but under 10 days it says too few days to tell', async () => {
    cal = { days: [], loggedDays: 8 };
    corr = { tooFewDays: true, daysCovered: 8, minDays: 10, correlations: [] };
    render(<PatternsPanel />);
    expect(await screen.findByText(/Too few days to tell yet — 8 of 10/)).toBeTruthy();
  });
  it('writes each pattern as a sentence', () => {
    expect(sentenceFor({ name: 'Exercise', samples: 5, delta: 0.8, effect: 'lifts' })).toBe('On days you tagged Exercise, your mood was about 0.8 higher than usual (5 days).');
    expect(sentenceFor({ name: 'Work', samples: 1, delta: -1.2, effect: 'lowers' })).toContain('1.2 lower than usual (1 day)');
  });
  it('tapping a day opens what was recorded that day', async () => {
    cal = { days: [{ date: `${month}-01`, mood: 4, count: 1 }], loggedDays: 9 };
    corr = { correlations: [{ name: 'Sleep', samples: 4, delta: 0.5, effect: 'lifts' }] };
    render(<PatternsPanel />);
    const day = await screen.findByRole('gridcell', { name: /1: Good/ });
    fireEvent.click(day);
    await waitFor(() => expect(screen.getByText(/Slept 7 h/)).toBeTruthy());
    expect(screen.getByText(/calm/)).toBeTruthy();
    expect(screen.getByText(/On days you tagged Sleep/)).toBeTruthy();
  });
});
