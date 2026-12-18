// Mind step 16: report — only picked sections are requested and shown; journal off by default.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: any[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, _a: string, input: any) => {
    calls.push(input);
    const mood = input.sections.includes('mood');
    return { data: { ok: true, result: {
      summary: { periodDays: input.days, from: '2026-11-01', to: '2026-12-01', sections: input.sections },
      csv: mood ? 'date,mood' : '', text: `Mind Self-Tracking Report\n${mood ? 'Mood: 2 check-ins' : ''}`,
      moodLog: mood ? [{ date: '2026-11-01', mood: 2 }, { date: '2026-11-02', mood: 4 }] : undefined,
    } } };
  }),
}));

import { MhReportPanel } from '@/components/mental-health/MhReportPanel';

describe('Mind step 16 — report', () => {
  beforeEach(() => { calls.length = 0; });

  it('journal is unticked by default and only ticked sections are requested', async () => {
    render(<MhReportPanel />);
    expect((screen.getByLabelText(/Journal \(titles only\)/) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText('Sleep'));
    fireEvent.click(screen.getByLabelText('Practice (minutes sat)'));
    fireEvent.click(screen.getByRole('button', { name: /make report/i }));
    await screen.findByText(/Preview/);
    expect(calls[0].sections).toEqual(['mood']);
    expect(screen.getByRole('img', { name: /Mood from/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /PDF/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mood CSV/ })).toBeTruthy();
  });

  it('without mood there is no chart and no CSV button', async () => {
    render(<MhReportPanel />);
    fireEvent.click(screen.getByLabelText('Mood check-ins'));
    fireEvent.click(screen.getByRole('button', { name: /make report/i }));
    await waitFor(() => expect(calls.length).toBe(1));
    await screen.findByText(/Preview/);
    expect(calls[0].sections).toEqual(['sleep', 'practice']);
    expect(screen.queryByRole('img', { name: /Mood from/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Mood CSV/ })).toBeNull();
  });

  it('refuses to make an empty report', async () => {
    render(<MhReportPanel />);
    for (const l of ['Mood check-ins', 'Sleep', 'Practice (minutes sat)']) fireEvent.click(screen.getByLabelText(l));
    fireEvent.click(screen.getByRole('button', { name: /make report/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least one/);
    expect(calls.length).toBe(0);
  });
});
