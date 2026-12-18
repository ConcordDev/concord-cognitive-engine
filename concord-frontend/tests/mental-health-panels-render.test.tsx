/**
 * /lenses/mental-health — render tests for the four panels the
 * full-lens build changed (GB-1252 diff-coverage gate: changed files
 * must clear 60%).
 *
 * MhMoodPanel (S-MH-3 trend label), MhPracticePanel (S-MH-2 breathing
 * player), MhCompanionPanel (F5 in-tab 988 pointer),
 * MentalHealthActionPanel (S-MH-1 tracked Mood/Journal tiles).
 *
 * Every state is driven by a mocked lensRun standing in for the real
 * backend, in exactly the shapes server/domains/mentalhealth.js
 * returns. No fabricated product behaviour: the assertions are the
 * pass findings' own fixtures.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

// ── backend mock — the panels' single channel ────────────────────────
const lensRun = vi.fn();
const runDomain = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
  api: { post: vi.fn(async () => ({ data: { ok: true, message: { id: 'msg_1' } } })), delete: vi.fn(async () => ({ data: { ok: true } })) },
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomain(...args) } },
}));

vi.mock('@/components/ui', () => ({
  ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
    <div role="alert">{message}<button type="button" onClick={onRetry}>Retry</button></div>
  ),
}));

vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));

vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({
  withContentLicense: (input: unknown) => input,
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null,
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, {
    get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]),
  });
});

import { MhMoodPanel } from '@/components/mental-health/MhMoodPanel';
import { MhPracticePanel } from '@/components/mental-health/MhPracticePanel';
import { MhCompanionPanel } from '@/components/mental-health/MhCompanionPanel';
import { MentalHealthActionPanel } from '@/components/mental-health/MentalHealthActionPanel';

const env = (result: unknown) => ({ data: { ok: true, result } });
const PATTERNS = [
  { id: 'box', name: 'Box breathing', inhale: 4, hold1: 4, exhale: 4, hold2: 4, use: 'Calm under acute stress' },
  { id: '478', name: '4-7-8 breathing', inhale: 4, hold1: 7, exhale: 8, hold2: 0, use: 'Falling asleep' },
];

beforeEach(() => {
  lensRun.mockReset(); runDomain.mockReset();
  // jsdom has no scrollTo — MhCompanionPanel's autoscroll effect calls it.
  Element.prototype.scrollTo = () => {};
});
afterEach(() => { vi.useRealTimers(); });

// ── MhMoodPanel ──────────────────────────────────────────────────────
describe('MhMoodPanel — S-MH-3 trend honesty', () => {
  it('a single check-in renders "Not enough data yet", never "Stable"', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'mood-history') return env({ series: [{ id: 'm1', mood: 3, energy: null, label: null, note: null, date: '2026-11-04' }], count: 1 });
      if (action === 'mood-insights') return env({ entries: 1, average: 3, trend: 'not-enough-data', distribution: { 3: 1 } });
      return env({});
    });
    render(<MhMoodPanel onChange={() => {}} />);
    expect(await screen.findByText('Not enough data yet')).toBeTruthy();
    expect(screen.queryByText('Stable')).toBeNull();
    expect(screen.getByText('Check-ins')).toBeTruthy();
  });

  it('a computed trend renders its label and the series chart placeholder for one point', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'mood-history') return env({ series: [
        { id: 'm1', mood: 2, energy: null, label: null, note: null, date: '2026-11-01' },
        { id: 'm2', mood: 5, energy: null, label: null, note: null, date: '2026-11-04' },
      ], count: 2 });
      if (action === 'mood-insights') return env({ entries: 4, average: 3.5, trend: 'improving', distribution: { 2: 2, 5: 2 } });
      return env({});
    });
    render(<MhMoodPanel onChange={() => {}} />);
    expect(await screen.findByText('Improving')).toBeTruthy();
    expect(screen.getByText('Avg mood')).toBeTruthy();
  });

  it('checking in posts mood-log and refreshes', async () => {
    const calls: string[] = [];
    lensRun.mockImplementation(async (_d: string, action: string) => {
      calls.push(action);
      if (action === 'mood-history') return env({ series: [], count: 0 });
      if (action === 'mood-insights') return env({ entries: 0, average: null, trend: 'no_data', distribution: {} });
      return env({ entry: { id: 'm9' } });
    });
    render(<MhMoodPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(calls).toContain('mood-log'));
  });

  it('a failed load shows the error state with retry', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'STATE unavailable' } });
    render(<MhMoodPanel onChange={() => {}} />);
    expect(await screen.findByText('STATE unavailable')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

// ── MhPracticePanel ──────────────────────────────────────────────────
describe('MhPracticePanel — S-MH-2 breathing player', () => {
  const practiceBackend = (calls: { action: string; input?: Record<string, unknown> }[]) => async (_d: string, action: string, input?: Record<string, unknown>) => {
    calls.push({ action, input });
    if (action === 'session-history') return env({ sessions: [{ id: 's1', type: 'meditation', durationMin: 10, title: null, date: '2026-11-04' }], count: 1 });
    if (action === 'course-list') return env({ courses: [{ id: 'c1', name: 'Basics', category: 'mindfulness', totalSessions: 10, completedSessions: 3, progressPct: 30, complete: false }] });
    if (action === 'breathing-patterns') return env({ patterns: PATTERNS });
    return env({ entry: { id: 'x1' } });
  };

  it('renders patterns, sessions and course progress from the store', async () => {
    const calls: { action: string }[] = [];
    lensRun.mockImplementation(practiceBackend(calls));
    render(<MhPracticePanel onChange={() => {}} />);
    expect(await screen.findByText('Box breathing')).toBeTruthy();
    expect(screen.getByText('4-7-8 breathing')).toBeTruthy();
    expect(screen.getByText('Basics')).toBeTruthy();
    expect(screen.getByText('Recent sessions')).toBeTruthy();
  });

  it('the player steps phases on a timer and Stop logs only completed rounds', async () => {
    vi.useFakeTimers();
    const calls: { action: string; input?: Record<string, unknown> }[] = [];
    lensRun.mockImplementation(practiceBackend(calls));
    render(<MhPracticePanel onChange={() => {}} />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getAllByRole('button', { name: 'Breathe 6 rounds' })[0]);
    expect(screen.getByText('Breathe in')).toBeTruthy();
    expect(screen.getByText(/Round 1 of 6/)).toBeTruthy();
    // one full box round = 16s of phases; step second-by-second with
    // async flushes — React's scheduler drains between fake-timer ticks
    for (let i = 0; i < 17; i++) { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); }
    expect(screen.getByText(/Round 2 of 6/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => { await Promise.resolve(); });
    const log = calls.find((c) => c.action === 'breathing-log');
    expect(log?.input).toEqual({ patternId: 'box', rounds: 1 });
    expect(screen.getByText(/1 completed round logged/)).toBeTruthy();
  });

  it('logging a session and creating a course hit their verbs; an empty course name errors', async () => {
    const calls: { action: string }[] = [];
    lensRun.mockImplementation(practiceBackend(calls));
    render(<MhPracticePanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Log$/ }));
    await waitFor(() => expect(calls.map((c) => c.action)).toContain('session-log'));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByText('Course name is required.')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/New course/), { target: { value: 'Foundations' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(calls.map((c) => c.action)).toContain('course-create'));
    fireEvent.click(screen.getByRole('button', { name: 'Complete next session' }));
    await waitFor(() => expect(calls.map((c) => c.action)).toContain('course-complete-session'));
  });
});

// ── MhCompanionPanel ─────────────────────────────────────────────────
describe('MhCompanionPanel — F5 crisis pointer', () => {
  it('the 988 pointer is visible with no risk flag and no turns', async () => {
    lensRun.mockResolvedValue(env({ turns: [] }));
    render(<MhCompanionPanel />);
    expect(await screen.findByText(/In crisis\? Call or text/)).toBeTruthy();
    expect(screen.getByText(/quiet space to put feelings into words/)).toBeTruthy();
    expect(screen.getByText(/not a therapist and not medical advice/)).toBeTruthy();
  });

  it('a risk-flagged turn raises the crisis banner; sending posts companion-chat', async () => {
    const calls: string[] = [];
    lensRun.mockImplementation(async (_d: string, action: string) => {
      calls.push(action);
      if (action === 'companion-history') return env({ turns: [
        { role: 'user', content: 'rough night', at: '2026-11-04T01:00:00Z' },
        { role: 'assistant', content: 'I hear you.', at: '2026-11-04T01:00:05Z', riskFlag: true },
      ] });
      return env({});
    });
    render(<MhCompanionPanel />);
    expect(await screen.findByText(/call or text/)).toBeTruthy();
    expect(screen.getByText('rough night')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('How are you feeling?'), { target: { value: 'a bit better' } });
    fireEvent.click(screen.getByRole('button', { name: '' }));
    await waitFor(() => expect(calls).toContain('companion-chat'));
  });
});

// ── MentalHealthActionPanel ──────────────────────────────────────────
// Mind step 9: the Toolkit panel is read-only reference (crisis lines + CDC
// statistics). The tracked-mood tile, journal tile, mood series box, Mint, DM,
// Publish and agent action were removed on purpose; these tests changed with them.
describe('MentalHealthActionPanel — read-only Toolkit reference', () => {
  const macro = async (_d: string, action: string) => {
    if (action === 'crisis-hotlines') return { data: { ok: true, result: { country: 'US', hotlines: { primary: { name: '988 Suicide & Crisis Lifeline', phone: '988' } }, lastChecked: '2026-05-16' } } };
    if (action === 'cdc-mental-health-stats') return { data: { ok: true, result: { year: 2023, stateAbbr: 'NY', count: 2, measures: [
      { measure: 'Frequent mental distress', value: 13.2, confidenceLow: 12.1, confidenceHigh: 14.3 },
    ] } } };
    return { data: { ok: true, result: {} } };
  };

  it('renders the crisis directory with its last-checked date', async () => {
    runDomain.mockImplementation(macro);
    render(<MentalHealthActionPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Crisis lines/ }));
    expect(await screen.findByText(/988 Suicide & Crisis Lifeline/)).toBeTruthy();
    expect(screen.getByText(/Last checked 2026-05-16/)).toBeTruthy();
  });

  it('CDC statistics needs a year and state, then shows the measures', async () => {
    runDomain.mockImplementation(macro);
    render(<MentalHealthActionPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /CDC statistics/ }));
    expect(await screen.findByText('Enter a year and a two-letter state.')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('State'), { target: { value: 'NY' } });
    fireEvent.change(screen.getByPlaceholderText('Year'), { target: { value: '2023' } });
    fireEvent.click(screen.getByRole('button', { name: /CDC statistics/ }));
    expect(await screen.findByText('Frequent mental distress')).toBeTruthy();
    expect(screen.getByText('13.2%')).toBeTruthy();
  });

  it('has no free-text recipient, no Mint, no Publish, no DM', async () => {
    runDomain.mockImplementation(macro);
    render(<MentalHealthActionPanel />);
    await screen.findByRole('button', { name: /Crisis lines/ });
    expect(screen.queryByPlaceholderText(/recipient/i)).toBeNull();
    for (const n of [/Mint/, /Publish/, /^DM/]) expect(screen.queryByRole('button', { name: n })).toBeNull();
  });
});
