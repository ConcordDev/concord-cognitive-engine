/**
 * CrisisCard + the six panels that show it when a save result carries
 * riskFlag: true (server/lib/risk-check.js). The save already succeeded; the
 * card is additive and must not appear for riskFlag false.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));
vi.mock('@/components/ui', () => ({
  ErrorState: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));
vi.mock('@/components/common/StickyDeleteConfirm', () => ({ StickyDeleteConfirm: () => null }));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null,
}));

import { CrisisCard, dialString } from '@/components/mental-health/CrisisCard';
import { MhMoodPanel } from '@/components/mental-health/MhMoodPanel';
import { MhFactorsPanel } from '@/components/mental-health/MhFactorsPanel';
import { MhReflectPanel } from '@/components/mental-health/MhReflectPanel';
import { MhWorksheetsPanel } from '@/components/mental-health/MhWorksheetsPanel';
import { MhSafetyPlanPanel } from '@/components/mental-health/MhSafetyPlanPanel';
import { MhCompanionPanel } from '@/components/mental-health/MhCompanionPanel';

const env = (result: unknown) => ({ data: { ok: true, result } });
let flag = true;

const SECTIONS = [{ key: 'warningSigns', label: 'Warning signs' }, { key: 'reasonsToLive', label: 'Reasons' }];
function backend(plan: unknown = null) {
  return async (_d: string, action: string, input?: Record<string, unknown>) => {
    switch (action) {
      case 'crisis-hotlines': {
        const uk = input?.country === 'UK';
        return env({ country: input?.country, available: true, hotlines: { primary: uk
          ? { name: 'Samaritans', phone: '116 123', availability: '24/7' }
          : { name: '988 Suicide and Crisis Lifeline', phone: '988', text: '988', chat: 'https://988lifeline.org/chat/', availability: '24/7' } } });
      }
      case 'safety-plan-get': return env({ plan, sections: SECTIONS, hasPlan: !!plan });
      case 'safety-plan-template': return env({ sections: SECTIONS, crisisLine: { name: '988', phone: '988', text: '988' }, note: '' });
      case 'mood-history': return env({ series: [], count: 0 });
      case 'mood-insights': return env({ entries: 0, average: null, trend: 'no_data', distribution: {} });
      case 'factor-list': return env({ factors: [{ id: 'f1', name: 'Exercise', group: 'activity', icon: null }] });
      case 'factor-correlations': return env({ hasData: false, baseline: null, correlations: [] });
      case 'gratitude-list': return env({ entries: [] });
      case 'goal-status': return env({ goal: null });
      case 'worksheet-templates': return env({ templates: [{ id: 't1', title: 'Thought Record', modality: 'CBT', fieldCount: 1, fields: [{ key: 'thought', label: 'Thought' }] }] });
      case 'worksheet-list': return env({ worksheets: [] });
      case 'companion-history': return env({ turns: [] });
      case 'mood-log': case 'mood-log-tagged': case 'gratitude-add': case 'worksheet-save': case 'safety-plan-save': case 'companion-chat':
        return env({ entry: { id: 'x' }, worksheet: { id: 'w' }, plan: null, reply: 'ok', riskFlag: flag });
      default: return env({});
    }
  };
}

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(backend());
  flag = true;
  Element.prototype.scrollTo = () => {};
});

describe('CrisisCard', () => {
  it('is an accessible, focused, calm card with a valid tel link from the server hotline data', async () => {
    const onDismiss = vi.fn();
    render(<CrisisCard onDismiss={onDismiss} />);
    const card = screen.getByRole('alertdialog', { name: 'Support is available' });
    expect(document.activeElement).toBe(card);
    expect(screen.getByText(/You don.t have to go through this alone/)).toBeTruthy();
    const call = await screen.findByRole('link', { name: /Call 988/ });
    expect(call.getAttribute('href')).toBe('tel:988');
    expect(screen.getByText(/Text: 988/)).toBeTruthy();
    expect(screen.getByText('Chat online').getAttribute('href')).toContain('988lifeline.org');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss support card' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('switches country and strips formatting from the dial string', async () => {
    render(<CrisisCard onDismiss={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'UK' }));
    const call = await screen.findByRole('link', { name: /Call 116 123/ });
    expect(call.getAttribute('href')).toBe('tel:116123');
    expect(dialString('+1 (800) 555-0100')).toBe('tel:+18005550100'.slice(4));
  });

  it("shows the person's own safety plan when they have one", async () => {
    lensRun.mockImplementation(backend({ sections: { warningSigns: ['Not sleeping'], reasonsToLive: [] } }));
    render(<CrisisCard onDismiss={() => {}} />);
    const plan = await screen.findByTestId('crisis-card-plan');
    expect(plan.textContent).toContain('Warning signs');
    expect(plan.textContent).toContain('Not sleeping');
    expect(plan.textContent).not.toContain('Reasons');
  });

  it('shows no plan block when there is none and tolerates empty hotline data', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: null } });
    render(<CrisisCard onDismiss={() => {}} />);
    await waitFor(() => expect(lensRun).toHaveBeenCalled());
    expect(screen.queryByTestId('crisis-card-plan')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

const SAVES = ['mood-log', 'mood-log-tagged', 'gratitude-add', 'worksheet-save', 'safety-plan-save', 'companion-chat'];
const CARD = { role: 'alertdialog', name: 'Support is available' } as const;

const CASES: { name: string; render: () => void; act: () => Promise<void> }[] = [
  {
    name: 'MhMoodPanel',
    render: () => { render(<MhMoodPanel onChange={() => {}} />); },
    act: async () => {
      fireEvent.change(await screen.findByLabelText('Check-in note'), { target: { value: 'I feel hopeless' } });
      fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    },
  },
  {
    name: 'MhFactorsPanel',
    render: () => { render(<MhFactorsPanel onChange={() => {}} />); },
    act: async () => {
      await screen.findByText('Tagged mood check-in');
      const save = screen.getAllByRole('button').find((b) => /log|check|save/i.test(b.textContent || '') && !b.getAttribute('aria-label'));
      fireEvent.click(save!);
    },
  },
  {
    name: 'MhReflectPanel',
    render: () => { render(<MhReflectPanel onChange={() => {}} />); },
    act: async () => {
      fireEvent.change(await screen.findByLabelText('Gratitude entry 1'), { target: { value: 'no point trying' } });
      fireEvent.click(screen.getByRole('button', { name: /Save entry/ }));
    },
  },
  {
    name: 'MhWorksheetsPanel',
    render: () => { render(<MhWorksheetsPanel />); },
    act: async () => {
      fireEvent.click(await screen.findByText('Thought Record'));
      fireEvent.change(await screen.findByLabelText('Thought'), { target: { value: 'hopeless' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save worksheet' }));
    },
  },
  {
    name: 'MhSafetyPlanPanel',
    render: () => { render(<MhSafetyPlanPanel />); },
    act: async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Build plan/ }));
      fireEvent.change(await screen.findByLabelText('Warning signs item', { selector: 'input' }), { target: { value: 'hopeless' } });
      fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    },
  },
  {
    name: 'MhCompanionPanel',
    render: () => { render(<MhCompanionPanel />); },
    act: async () => {
      fireEvent.change(await screen.findByLabelText('Message to companion'), { target: { value: 'some nights I feel hopeless' } });
      fireEvent.keyDown(screen.getByLabelText('Message to companion'), { key: 'Enter' });
    },
  },
];

describe.each(CASES)('$name shows the CrisisCard on riskFlag', (c) => {
  it('shows it when the save returns riskFlag true, and it can be dismissed', async () => {
    flag = true;
    c.render();
    await c.act();
    expect(await screen.findByRole(CARD.role, { name: CARD.name })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss support card' }));
    expect(screen.queryByRole(CARD.role, { name: CARD.name })).toBeNull();
  });
  it('does not show it when riskFlag is false', async () => {
    flag = false;
    c.render();
    await c.act();
    await waitFor(() => expect(lensRun.mock.calls.some((x) => SAVES.includes(x[1] as string))).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole(CARD.role, { name: CARD.name })).toBeNull();
  });
});

describe('edit paths', () => {
  it('mood-update and gratitude-update with riskFlag true also show the card', async () => {
    lensRun.mockImplementation(async (d: string, a: string, i?: Record<string, unknown>) => {
      if (a === 'mood-history') return env({ series: [{ id: 'm1', mood: 3, energy: null, label: null, note: 'ok', date: '2026-11-04' }], count: 1 });
      if (a === 'mood-update') return env({ entry: { id: 'm1' }, riskFlag: true });
      return backend()(d, a, i);
    });
    render(<MhMoodPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /edit/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alertdialog', { name: 'Support is available' })).toBeTruthy();
  });
  it('gratitude-update', async () => {
    lensRun.mockImplementation(async (d: string, a: string, i?: Record<string, unknown>) => {
      if (a === 'gratitude-list') return env({ entries: [{ id: 'g1', items: ['sun'], date: '2026-11-04' }] });
      if (a === 'gratitude-update') return env({ entry: { id: 'g1' }, riskFlag: true });
      return backend()(d, a, i);
    });
    render(<MhReflectPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alertdialog', { name: 'Support is available' })).toBeTruthy();
  });
});

describe('MhFactorsPanel — factor management and correlations', () => {
  it('renders correlations, adds a factor, rejects an empty name, and deletes a factor', async () => {
    const calls: string[] = [];
    lensRun.mockImplementation(async (d: string, a: string, i?: Record<string, unknown>) => {
      calls.push(a);
      if (a === 'factor-correlations') return env({ hasData: true, baseline: 3.2, entriesAnalyzed: 6, correlations: [
        { factorId: 'f1', name: 'Exercise', group: 'activity', samples: 3, avgMood: 4, delta: 0.8, effect: 'lifts' },
        { factorId: 'f2', name: 'Overtime', group: 'work', samples: 3, avgMood: 2, delta: -1.2, effect: 'lowers' },
        { factorId: 'f3', name: 'Tea', group: 'food', samples: 2, avgMood: 3.2, delta: 0, effect: 'neutral' },
      ] });
      return backend()(d, a, i);
    });
    render(<MhFactorsPanel onChange={() => {}} />);
    expect(await screen.findByText(/Baseline mood 3.2/)).toBeTruthy();
    expect(screen.getByText('+0.8')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Enter a factor name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New factor'), { target: { value: 'Walk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls).toContain('factor-create'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete factor' }));
    await waitFor(() => expect(calls).toContain('factor-delete'));
  });
});
