// Mind step 7: a worksheet fills one step per screen, saves each step as a
// draft, and after a remount (a tab switch) reopens at the step with answers.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const FIELDS = [
  { key: 'situation', label: 'Situation?', help: 'Just the facts.' },
  { key: 'emotion', label: 'Emotion?', help: 'Name it.' },
  { key: 'automaticThought', label: 'Hot thought?', help: 'First thought.' },
];
let sheets: Array<Record<string, unknown>> = [];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string, p: Record<string, unknown>) => {
    if (a === 'worksheet-templates') return { data: { ok: true, result: { templates: [{ id: 'thought_record', title: 'Thought Record', modality: 'CBT', fieldCount: 3, fields: FIELDS }] } } };
    if (a === 'worksheet-list') return { data: { ok: true, result: { worksheets: sheets } } };
    if (a === 'worksheet-save') {
      const responses = p.responses as Record<string, string>;
      let w = sheets.find((s) => s.id === p.id) as Record<string, unknown> | undefined;
      if (!w) { w = { id: 'w1', templateId: p.templateId, title: 'Thought Record', date: '2026-12-18' }; sheets.push(w); }
      Object.assign(w, { responses, answered: Object.values(responses).filter(Boolean).length, totalFields: 3, status: p.status, step: p.step });
      return { data: { ok: true, result: { worksheet: w, riskFlag: false } } };
    }
    return { data: { ok: true, result: {} } };
  }),
}));

import { WorksheetsPanel } from '@/components/mind/WorksheetsPanel';

beforeEach(() => { sheets = []; });

describe('worksheet stepper', () => {
  it('fills 2 steps, switches away, comes back at step 3 with answers', async () => {
    const { unmount } = render(<WorksheetsPanel />);
    await waitFor(() => fireEvent.click(screen.getByText('Thought Record')));
    fireEvent.change(await screen.findByLabelText('Situation?'), { target: { value: 'late for work' } });
    expect(screen.getByText('Just the facts.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.change(await screen.findByLabelText('Emotion?'), { target: { value: 'anxious 70' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByLabelText('Hot thought?');
    unmount(); // the tab switch

    render(<WorksheetsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /resume thought record/i }));
    await screen.findByLabelText('Hot thought?');
    expect(screen.getByText('Step 3 of 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect((await screen.findByLabelText('Emotion?') as HTMLTextAreaElement).value).toBe('anxious 70');
    expect(sheets).toHaveLength(1);
  });

  it('finishing moves it to Completed', async () => {
    render(<WorksheetsPanel />);
    await waitFor(() => fireEvent.click(screen.getByText('Thought Record')));
    fireEvent.change(await screen.findByLabelText('Situation?'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByLabelText('Emotion?');
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByLabelText('Hot thought?');
    fireEvent.click(screen.getByRole('button', { name: /finish worksheet/i }));
    await waitFor(() => expect(screen.getByText('Completed (1)')).toBeTruthy());
  });
});
