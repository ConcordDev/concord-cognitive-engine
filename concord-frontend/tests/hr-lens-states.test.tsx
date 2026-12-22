/**
 * /lenses/hr — four-UX-state contract for the HR lens's compute surface.
 *
 * The HR lens's load-bearing wired surface is HrActionPanel's four pure
 * calculators (compensationBenchmark / turnoverAnalysis / interviewScorecard /
 * ptoBalance), each driven through the REAL channel:
 *   HrActionPanel → callMacro(action, input) →
 *   apiHelpers.lens.runDomain('hr', action, { input })
 * and rendered field-for-field into result cards. Before the 2026-06-28
 * alignment fix EVERY card was DEAD (handler returned a different field set than
 * the card reads) — so this test pins the four states against that real channel
 * AND the EXACT rendered fields, so a green test can't coexist with blank cards:
 *
 *   EMPTY     — panel mounted, nothing run yet → NO result card, honest idle
 *   LOADING   — an in-flight macro → the pressed action shows a busy spinner
 *   ERROR     — a failed macro ({ok:false}) → a role-bearing red feedback line
 *               (the exact handler error), never a swallowed-fetch silent-empty
 *   POPULATED — a real macro result renders the EXACT aligned fields
 *               (market50 / ratePct / recommendation / remaining)
 *
 * No fabricated data: every state is driven by a mocked runDomain standing in
 * for the real /api/lens/run backend, returning the handler's true envelope
 * shape ({ data: { ok, result } }).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

// ── the real compute channel: apiHelpers.lens.runDomain ─────────────────────
const runDomain = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(() => Promise.resolve({ data: {} })), delete: vi.fn(() => Promise.resolve({ data: {} })), get: vi.fn(() => Promise.resolve({ data: {} })) },
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
  lensRun: vi.fn(() => Promise.resolve({ data: { ok: true, result: {} } })),
}));

// panel-polish piping + recall: inert (no substrate side effects in the test).
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));

vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: import('react').ReactNode }) => children,
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, { get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]) });
});

import { HrActionPanel } from '@/components/hr/HrActionPanel';

beforeEach(() => {
  runDomain.mockReset();
});

// Helper: type into an input by placeholder, then click an action button by its
// visible label.
function setInput(container: HTMLElement, placeholder: string, value: string) {
  const el = container.querySelector(`input[placeholder="${placeholder}"]`) as HTMLInputElement;
  expect(el).toBeTruthy();
  fireEvent.change(el, { target: { value } });
}
function clickAction(getAllByText: (t: string) => HTMLElement[], label: string) {
  const btn = getAllByText(label).find((n) => n.closest('button'))?.closest('button') as HTMLButtonElement;
  expect(btn).toBeTruthy();
  fireEvent.click(btn);
}

describe('hr lens — four UX states (HrActionPanel calculators)', () => {
  it('the pay benchmark is gone: no comp button, no dollar figure, a plain note about why', () => {
    const { queryByText, getByText } = render(<HrActionPanel />);
    expect(queryByText('Comp')).toBeNull();
    expect(getByText(/no wage data source is connected/i)).toBeInTheDocument();
    expect(runDomain).not.toHaveBeenCalled();
  });

  it('does not offer the developer actions (mint, DM, publish, retain agent)', () => {
    const { queryByText } = render(<HrActionPanel />);
    for (const label of ['Mint', 'DM', 'Publish', 'Retain']) expect(queryByText(label)).toBeNull();
  });

  it('EMPTY: nothing run yet → no result card is rendered', () => {
    const { queryByText } = render(<HrActionPanel />);
    expect(queryByText(/typical \d/i)).toBeNull();
    expect(queryByText(/pass mark/i)).toBeNull();
    expect(queryByText(/carries over/i)).toBeNull();
  });

  it('WIRING: turnover calls the hr domain with the flat input the handler reads', async () => {
    runDomain.mockResolvedValue({ data: { ok: true, result: { ratePct: 10, benchmarkPct: 13, band: 'healthy' } } });
    const { container, getAllByText } = render(<HrActionPanel />);
    setInput(container, 'People on the team', '100');
    setInput(container, 'Left in last 12 months', '10');
    await act(async () => { clickAction(getAllByText, 'Turnover'); });
    await waitFor(() => expect(runDomain).toHaveBeenCalled());
    const [domain, action, body] = runDomain.mock.calls[0];
    expect(domain).toBe('hr');
    expect(action).toBe('turnoverAnalysis');
    expect(body).toEqual({ input: { headcount: 100, leaversLast12Months: 10 } });
  });

  it('LOADING: an in-flight macro shows a busy spinner on the pressed action', async () => {
    let resolve!: (v: unknown) => void;
    runDomain.mockReturnValue(new Promise((r) => { resolve = r; }));
    const { container, getAllByText } = render(<HrActionPanel />);
    setInput(container, 'People on the team', '100');
    setInput(container, 'Left in last 12 months', '10');
    await act(async () => { clickAction(getAllByText, 'Turnover'); });
    await waitFor(() => expect(container.querySelector('[data-testid="icon-Loader2"]')).toBeTruthy());
    await act(async () => { resolve({ data: { ok: true, result: { ratePct: 10, benchmarkPct: 13, band: 'healthy' } } }); });
  });

  it('ERROR: a failed macro surfaces the exact handler error, never a silent-empty', async () => {
    runDomain.mockResolvedValue({ data: { ok: false, error: 'headcount must be positive' } });
    const { container, getAllByText, getByText, queryByText } = render(<HrActionPanel />);
    setInput(container, 'People on the team', '100');
    setInput(container, 'Left in last 12 months', '10');
    await act(async () => { clickAction(getAllByText, 'Turnover'); });
    await waitFor(() => expect(getByText(/headcount must be positive/i)).toBeInTheDocument());
    expect(queryByText(/typical \d/i)).toBeNull();
  });

  it('POPULATED: each calculator renders the EXACT aligned fields it reads', async () => {
    runDomain.mockResolvedValueOnce({ data: { ok: true, result: { ratePct: 26.1, benchmarkPct: 13, topReason: 'Pay below market', band: 'critical' } } });
    const { container, getAllByText, getByText } = render(<HrActionPanel />);
    setInput(container, 'People on the team', '100');
    setInput(container, 'Left in last 12 months', '30');
    await act(async () => { clickAction(getAllByText, 'Turnover'); });
    await waitFor(() => expect(getByText('Turnover (critical)')).toBeInTheDocument());
    expect(getByText('26.1%')).toBeInTheDocument();
    expect(getByText('typical 13%')).toBeInTheDocument();
    expect(getByText('Top reason: Pay below market')).toBeInTheDocument();

    runDomain.mockResolvedValueOnce({ data: { ok: true, result: { candidate: 'Dana', totalScore: 60, passingScore: 70, recommendation: 'maybe', topStrengths: ['technical'], topWeaknesses: ['systems'] } } });
    setInput(container, 'Candidate name', 'Dana');
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'technical 5\nsystems 1' } });
    await act(async () => { clickAction(getAllByText, 'Interview'); });
    await waitFor(() => expect(getByText('maybe')).toBeInTheDocument());
    expect(getByText('score 60, pass mark 70')).toBeInTheDocument();
    expect(getByText('Strong: technical')).toBeInTheDocument();
    expect(getByText('Weak: systems')).toBeInTheDocument();

    runDomain.mockResolvedValueOnce({ data: { ok: true, result: { employeeId: 'emp_42', accrued: 14, used: 3, remaining: 11, rolloverDate: '2027-01-01' } } });
    setInput(container, "Person's name or ID", 'emp_42');
    setInput(container, 'Days off per year', '24');
    await act(async () => { clickAction(getAllByText, 'Time off'); });
    await waitFor(() => expect(getByText('11 days')).toBeInTheDocument());
    expect(getByText('earned 14 · used 3')).toBeInTheDocument();
    expect(getByText('carries over: 2027-01-01')).toBeInTheDocument();
  });
});
