/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a) }));
import { Notebook, type NotebookEntry } from './Notebook';

// TEST fixtures: shapes copied from the server notebook projection.
const entry = (over: Partial<NotebookEntry>): NotebookEntry => ({
  id: 'c1', idea: 'TEST idea', status: 'supported', group: 'supported', label: 'Supported',
  reason: null, experiment: 'grid-losses', setup: 'the IEEE 14-bus test grid',
  inputs: [{ key: 'load', label: 'load as a share of the standard case', value: 1.6, unit: null }],
  comparedTo: [{ key: 'load', label: 'load as a share of the standard case', value: 0.8, unit: null }],
  prediction: { output: 'losses', label: 'power lost in lines and transformers', unit: null, is: 'above', value: 3, high: null, ratio: true },
  measured: 7.36969, value: 39.87, unit: 'MW',
  engine: { name: 'pandapower', op: 'load-flow', version: '3.1.2' },
  evidenceSha: 'a'.repeat(64), dtuId: 'dtu_theory_test1', createdAt: '2026-12-25T00:00:00.000Z',
  canCheck: true, checkRefusal: null, ...over,
});
const ENTRIES = [
  entry({ id: 'c-supported', idea: 'TEST supported idea' }),
  entry({ id: 'c-refuted', idea: 'TEST refuted idea', status: 'refuted', group: 'refuted', label: 'Refuted', dtuId: null }),
  entry({ id: 'c-failed', idea: 'TEST failed try', status: 'failed', group: 'couldnt',
    label: "Couldn't be tested — the try failed", reason: 'The solver run failed before it gave an answer.',
    measured: null, value: null, evidenceSha: null, dtuId: null, canCheck: false,
    checkRefusal: 'No test was recorded for this entry, so there is nothing to re-run.' }),
];
const COUNTS = { total: 3, supported: 1, refuted: 1, couldnt: 1 };

let listDown = false;
let empty = false;
let questionsMode: 'empty'|'loading'|'many'|'stale-empty' = 'empty';
let questionsReads = 0;
let resolveQuestions: ((v: unknown) => void) | null = null;
beforeEach(() => {
  listDown = false; empty = false; questionsMode = 'empty'; questionsReads = 0; resolveQuestions = null;
  lensCall.mockReset();
  lensCall.mockImplementation(async (_domain: string, action: string, input: Record<string, unknown>) => {
    if (action === 'notebook-list') {
      if (listDown) return { ok: false, error: 'The notebook could not be read.' };
      const filter = String(input.filter || 'all');
      const entries = empty ? [] : ENTRIES.filter((e) => filter === 'all' || e.group === filter);
      return { ok: true, result: { entries, counts: empty ? { total: 0, supported: 0, refuted: 0, couldnt: 0 } : COUNTS,
        total: entries.length, hasMore: false, note: 'Concord tests an idea when its autonomy setting allows.' } };
    }
    if (action === 'notebook-questions') {
      questionsReads += 1;
      if (questionsMode === 'stale-empty' && questionsReads > 1) {
        return { ok: false, error: 'Questions refresh failed.' };
      }
      if (questionsMode === 'loading') return new Promise((resolve) => { resolveQuestions = resolve; });
      if (questionsMode === 'many') {
        const offset = Number(input.offset || 0);
        const all = Array.from({ length: 25 }, (_, i) => ({ id: `q${i + 1}`, question: `TEST own question ${i + 1}?`, status: 'pending', reason: null, claimId: null, createdAt: 100 - i }));
        const page = all.slice(offset, offset + 20);
        return { ok: true, result: { questions: page, total: 25, hasMore: offset + page.length < 25 } };
      }
      return { ok: true, result: { questions: [], total: 0, hasMore: false } };
    }
    if (action === 'notebook-suggest') {
      const q = String(input.question || '');
      if (q.length > 280) return { ok: true, result: { alreadySuggested: false, note: 'Turned down.',
        question: { id: 'q-long', question: q, status: 'declined', reason: 'Too long — at most 280 characters.', claimId: null, createdAt: 1 } } };
      if (/hotter cell/i.test(q)) return { ok: true, result: { alreadySuggested: true, note: 'Saved.',
        question: { id: 'q1', question: q, status: 'pending', reason: null, claimId: null, createdAt: 1 } } };
      return { ok: true, result: { alreadySuggested: false, note: 'Saved for the picker. This does not promise your question will be tested.',
        question: { id: 'q2', question: q, status: 'pending', reason: null, claimId: null, createdAt: 2 } } };
    }
    if (action === 'notebook-check') return { ok: true, result: { check: {
      id: 'nbc1', status: 'checked', verdict: 'supported', measured: 7.36969, value: 39.87,
      baselineValue: 5.41, sameVerdict: true, reason: null,
      recorded: { status: 'supported', label: 'Supported', measured: 7.36969, value: 39.87 } } } };
    return { ok: false, error: `unexpected ${action}` };
  });
});
afterEach(() => cleanup());

describe('Notebook', () => {
  it('filters with true counts; refuted proud, failed never refuted', async () => {
    render(<Notebook />);
    expect(await screen.findByText('TEST supported idea')).toBeInTheDocument();
    expect(screen.getByText('TEST refuted idea')).toBeInTheDocument();
    expect(screen.getByText("Couldn't be tested — the try failed")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Every try \(3\)/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Refuted \(1\)/ }));
    await waitFor(() => expect(screen.queryByText('TEST supported idea')).not.toBeInTheDocument());
    expect(await screen.findByText('TEST refuted idea')).toBeInTheDocument();
    expect(screen.queryByText('TEST failed try')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Couldn't be tested \(1\)/ }));
    expect(await screen.findByText('TEST failed try')).toBeInTheDocument();
    expect(screen.getByText(/No test was recorded/)).toBeInTheDocument();
  });

  it('suggest shows counter, duplicate saved once, too-long declined with reason', async () => {
    render(<Notebook />);
    await screen.findByText('TEST supported idea');
    const box = screen.getByLabelText('Your question');
    fireEvent.change(box, { target: { value: 'Does a hotter cell run for less time?' } });
    expect(screen.getByText(/37 of 280 characters/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Suggest this question/ }));
    expect(await screen.findByText(/already suggested that — it is saved once/)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: `Why ${'x'.repeat(300)}?` } });
    fireEvent.click(screen.getByRole('button', { name: /Suggest this question/ }));
    expect((await screen.findAllByText(/Turned down: Too long/)).length).toBeGreaterThan(0);
  });

  it('check myself shows same inputs verdict inline against recorded', async () => {
    render(<Notebook />);
    await screen.findByText('TEST supported idea');
    fireEvent.click(screen.getAllByRole('button', { name: /Check this myself/ })[0]);
    expect(await screen.findByText(/Same test, same inputs, run again just now: supported/)).toBeInTheDocument();
    expect(screen.getByText(/The same verdict/)).toBeInTheDocument();
  });

  it('list failure is error with retry, never false-empty; empty is honest', async () => {
    listDown = true;
    const { unmount } = render(<Notebook />);
    expect(await screen.findByText('The notebook could not be read')).toBeInTheDocument();
    expect(screen.queryByText('No tries yet')).not.toBeInTheDocument();
    unmount();
    listDown = false; empty = true;
    render(<Notebook />);
    expect(await screen.findByText('No tries yet')).toBeInTheDocument();
    expect(screen.getByText(/Everything here is a real try/)).toBeInTheDocument();
  });
});


describe('Notebook pass2 questions', () => {
  it('questions loading is not None yet; pagination Showing X of Y + Show more', async () => {
    questionsMode = 'loading';
    const { unmount } = render(<Notebook />);
    expect(await screen.findByText(/Reading your suggested questions/)).toBeInTheDocument();
    expect(screen.queryByText(/None yet/)).not.toBeInTheDocument();
    resolveQuestions?.({ ok: true, result: { questions: [], total: 0, hasMore: false } });
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
    unmount();
    questionsMode = 'many';
    render(<Notebook />);
    expect(await screen.findByText('Showing 20 of 25')).toBeInTheDocument();
    expect(screen.getByText('TEST own question 20?')).toBeInTheDocument();
    expect(screen.queryByText('TEST own question 25?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Show more \(5 more\)/ }));
    expect(await screen.findByText('TEST own question 25?')).toBeInTheDocument();
    expect(screen.getByText('Showing 25 of 25')).toBeInTheDocument();
  });

  it('question counter counts emoji as code points', async () => {
    render(<Notebook />);
    await screen.findByText('TEST supported idea');
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: '🔥🔥🔥 does heat change runtime?' } });
    expect(screen.getByText(/29 of 280 characters/)).toBeInTheDocument();
  });
});

describe('Notebook pass3 stale-empty questions', () => {
  it('refresh failure after an empty read labels None yet as stale', async () => {
    questionsMode = 'stale-empty';
    render(<Notebook />);
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your question'), {
      target: { value: 'Does wind cool a battery pack down?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Suggest this question/ }));
    expect(await screen.findByText(/Showing the last read — refreshing failed: Questions refresh failed/)).toBeInTheDocument();
    expect(screen.getByText(/None yet/)).toBeInTheDocument();
  });
});
