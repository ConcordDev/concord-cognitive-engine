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

import { MhReportPanel, printReport } from '@/components/mental-health/MhReportPanel';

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

  it('downloads the text and the mood CSV as named files, and prints the escaped report', async () => {
    const files: { name: string; type: string }[] = [];
    let last: Blob;
    URL.createObjectURL = vi.fn((b: Blob) => { last = b; return 'blob:x'; }) as never;
    URL.revokeObjectURL = vi.fn();
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { files.push({ name: this.download, type: last.type }); });
    render(<MhReportPanel />);
    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    fireEvent.click(screen.getByRole('button', { name: /make report/i }));
    await screen.findByText(/Preview/);
    expect(calls[0].days).toBe(90);
    fireEvent.click(screen.getByRole('button', { name: /Text/ }));
    fireEvent.click(screen.getByRole('button', { name: /Mood CSV/ }));
    expect(files.map((f) => [f.name.replace(/\d{4}-\d{2}-\d{2}/, 'DAY'), f.type])).toEqual([['mind-report-DAY.txt', 'text/plain'], ['mind-report-DAY.csv', 'text/csv']]);
    spy.mockRestore();
  });

  it('puts user text into the print page as text, not markup', () => {
    printReport({ summary: { periodDays: 7, from: '', to: '', sections: [] }, csv: '', text: '<img src=x onerror=alert(1)> & more' });
    const doc = document.querySelector('iframe')!.contentDocument!;
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelector('pre')!.textContent).toContain('<img src=x onerror=alert(1)> & more');
  });
});
