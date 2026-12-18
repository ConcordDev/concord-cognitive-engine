// Mind step 8: the check-in. Nothing pre-selected, save needs a face, starter
// factors are there, Enter adds a custom one, "Saved" after the server says so.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const saves: Array<Record<string, unknown>> = [];
let riskNext = false;

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string, p: Record<string, unknown>) => {
    if (a === 'checkin-options') {
      return { data: { ok: true, result: {
        faces: [{ value: 1, label: 'Awful' }, { value: 2, label: 'Bad' }, { value: 3, label: 'Okay' }, { value: 4, label: 'Good' }, { value: 5, label: 'Great' }],
        feelings: ['calm', 'tired'],
        factors: [{ name: 'Sleep', custom: false }, { name: 'Work', custom: false }],
      } } };
    }
    if (a === 'checkin-save') { saves.push(p); return { data: { ok: true, result: { entry: { id: 'm1' }, riskFlag: riskNext } } }; }
    return { data: { ok: true, result: {} } };
  }),
}));

import { CheckIn } from '@/components/mind/CheckIn';

beforeEach(() => { saves.length = 0; riskNext = false; });

describe('check-in', () => {
  it('starts with no face chosen and refuses to save until one is', async () => {
    render(<CheckIn />);
    await waitFor(() => expect(screen.getByLabelText('Good')).toBeTruthy());
    for (const l of ['Awful', 'Bad', 'Okay', 'Good', 'Great']) expect(screen.getByLabelText(l).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('alert').textContent).toMatch(/Pick how you are/);
    expect(saves.length).toBe(0);
  });

  it('saves mood, feelings, starter and custom factors and a note, then says Saved', async () => {
    render(<CheckIn />);
    await waitFor(() => expect(screen.getByLabelText('Good')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Good'));
    fireEvent.click(screen.getByText('calm'));
    fireEvent.click(screen.getByText('Sleep'));
    const add = screen.getByLabelText('Add your own factor');
    fireEvent.change(add, { target: { value: 'Dog walk' } });
    fireEvent.keyDown(add, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'ok day' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved'));
    expect(saves[0]).toEqual({ mood: 4, feelings: ['calm'], factors: ['Sleep', 'Dog walk'], note: 'ok day' });
    expect(screen.getByLabelText('Good').getAttribute('aria-checked')).toBe('false');
  });

  it('shows help when the server flags the note', async () => {
    riskNext = true;
    render(<CheckIn />);
    await waitFor(() => expect(screen.getByLabelText('Awful')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Awful'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(document.body.textContent).toMatch(/things are really hard/);
  });
});
