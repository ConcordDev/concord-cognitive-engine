// Mind step 6: the journal panel writes a draft after you stop typing, reopens
// it, saves entries to the list, searches and deletes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

type E = { id: string; title: string; body: string; prompt: string | null; status: 'draft' | 'saved'; date: string; updatedAt: string };
let store: E[] = [];
let n = 0;
const calls: string[] = [];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string, p: Record<string, unknown>) => {
    calls.push(a);
    if (a === 'journal-prompts') return { data: { ok: true, result: { prompts: ['What is on your mind right now?'] } } };
    if (a === 'journal-list') {
      const q = String(p.q || '').toLowerCase();
      const entries = store.filter((e) => !q || e.body.toLowerCase().includes(q));
      return { data: { ok: true, result: { entries, count: entries.length, total: store.length } } };
    }
    if (a === 'journal-save') {
      let e = store.find((x) => x.id === p.id);
      if (!e) { e = { id: `j${++n}`, title: '', body: '', prompt: null, status: 'draft', date: '2026-12-18', updatedAt: '' }; store.unshift(e); }
      Object.assign(e, { title: p.title, body: p.body, prompt: p.prompt ?? null, status: p.status });
      return { data: { ok: true, result: { entry: e, riskFlag: /hopeless/.test(String(p.body)) } } };
    }
    if (a === 'journal-delete') { store = store.filter((x) => x.id !== p.id); return { data: { ok: true, result: {} } }; }
    return { data: { ok: true, result: {} } }; // crisis card lookups
  }),
}));

import { JournalPanel } from '@/components/mind/JournalPanel';

beforeEach(() => { store = []; n = 0; calls.length = 0; });

describe('journal panel', () => {
  it('autosaves a draft once, reopens it after remount, then saves the entry to the list', async () => {
    const { unmount } = render(<JournalPanel />);
    await waitFor(() => expect(screen.getByLabelText('Journal entry')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Journal entry'), { target: { value: 'half a thought' } });
    fireEvent.change(screen.getByLabelText('Journal entry'), { target: { value: 'half a thought, more' } });
    await waitFor(() => expect(screen.getByText('Draft saved')).toBeTruthy(), { timeout: 3000 });
    expect(calls.filter((c) => c === 'journal-save').length).toBe(1);
    expect(store).toHaveLength(1);
    unmount();

    render(<JournalPanel />);
    await waitFor(() => expect((screen.getByLabelText('Journal entry') as HTMLTextAreaElement).value).toBe('half a thought, more'));
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    await waitFor(() => expect(screen.getByText(/half a thought, more/)).toBeTruthy());
    expect(store).toHaveLength(1);
    expect(store[0].status).toBe('saved');
    expect((screen.getByLabelText('Journal entry') as HTMLTextAreaElement).value).toBe('');
  });

  it('shows the crisis card when the server flags risk words', async () => {
    render(<JournalPanel />);
    await waitFor(() => expect(screen.getByLabelText('Journal entry')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Journal entry'), { target: { value: 'I feel hopeless' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());
    expect(store[0].body).toBe('I feel hopeless');
  });

  it('refuses an empty save and says why', async () => {
    render(<JournalPanel />);
    await waitFor(() => expect(screen.getByLabelText('Journal entry')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save entry' })); });
    expect(screen.getByRole('alert').textContent).toMatch(/Write something first/);
    expect(calls).not.toContain('journal-save');
  });
});
