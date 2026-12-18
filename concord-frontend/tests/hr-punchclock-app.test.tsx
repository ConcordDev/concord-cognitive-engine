/**
 * HrApp — the Punch Clock shell: five rooms on a steel rail, one navigation
 * state, panels that stay mounted, room keys through useLensCommand, and a
 * rack whose cards are stamped only when the server confirms a punch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(), delete: vi.fn(), get: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

const registered: Array<{ id: string; keys: string; action: () => void }> = [];
vi.mock('@/hooks/useLensCommand', () => ({
  useLensCommand: (cmds: Array<{ id: string; keys: string; action: () => void }>) => {
    registered.length = 0;
    registered.push(...cmds);
  },
}));

vi.mock('next/font/google', () => {
  const f = (name: string) => () => ({ variable: `--${name}`, className: name });
  return { Big_Shoulders: f('d'), Mulish: f('s'), Sometype_Mono: f('m') };
});

function stub(name: string) {
  const Comp = () => React.createElement('div', { 'data-testid': `panel-${name}` }, name);
  Comp.displayName = name;
  return Comp;
}
vi.mock('@/components/hr/HrPeoplePanel', () => ({ HrPeoplePanel: stub('people') }));
vi.mock('@/components/hr/HrPerformancePanel', () => ({ HrPerformancePanel: stub('reviews') }));
vi.mock('@/components/hr/HrClockPanel', () => ({ HrClockPanel: stub('clock') }));
vi.mock('@/components/hr/HrTimeOffPanel', () => ({ HrTimeOffPanel: stub('timeoff') }));
vi.mock('@/components/hr/HrPayrollPanel', () => ({ HrPayrollPanel: stub('payroll') }));
vi.mock('@/components/hr/HrBenefitsPanel', () => ({ HrBenefitsPanel: stub('benefits') }));
vi.mock('@/components/hr/HrRecruitingPanel', () => ({ HrRecruitingPanel: stub('recruiting') }));
vi.mock('@/components/hr/HrCompliancePanel', () => ({ HrCompliancePanel: stub('paperwork') }));
vi.mock('@/components/hr/HrLearningPanel', () => ({ HrLearningPanel: stub('training') }));
vi.mock('@/components/hr/HrAnalyticsPanel', () => ({ HrAnalyticsPanel: stub('numbers') }));
vi.mock('@/components/hr/HrActionPanel', () => ({ HrActionPanel: stub('calc') }));
vi.mock('@/components/hr/BlsSeriesExplorer', () => ({ BlsSeriesExplorer: stub('bls') }));
vi.mock('@/components/hr/BlsWageForecast', () => ({ BlsWageForecast: stub('forecast') }));

import { HrApp } from '@/components/hr/HrApp';
import { announcePunch } from '@/components/hr/StampMark';

const env = (result: unknown) => ({ data: { ok: true, result } });
const PEOPLE = [
  { id: 'e1', name: 'Alex Doe', title: 'Barista', department: 'Floor', status: 'active' },
  { id: 'e2', name: 'Sam Lee', title: null, department: 'Floor', status: 'active' },
];

beforeEach(() => {
  lensRunMock.mockReset();
  registered.length = 0;
  lensRunMock.mockImplementation((_l: string, action: string) => {
    if (action === 'employee-list') return Promise.resolve(env({ employees: PEOPLE }));
    if (action === 'timeclock-list') return Promise.resolve(env({ timeZone: 'UTC', entries: [{ id: 't1', employeeId: 'e1', clockIn: '2026-12-17T08:02:00Z', clockOut: null }] }));
    return Promise.resolve(env({}));
  });
});

describe('HrApp rooms', () => {
  it('opens in the Rack, with the five rooms on the rail and no stat strip or count badges', async () => {
    const { container } = render(<HrApp />);
    const rail = container.querySelector('nav[aria-label="HR rooms"]') as HTMLElement;
    const labels = Array.from(rail.querySelectorAll('button.pc-room')).map((b) => b.textContent?.replace(/\d$/, '').trim());
    expect(labels).toEqual(['Rack', 'Clock', 'Pay Window', 'Hiring Board', 'Back Office']);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Rack');
    expect(await screen.findByTestId('panel-people')).toBeInTheDocument();
    expect(container.querySelector('.rounded-full')).toBeNull();
  });

  it('shows who is IN from the real time clock, and says so in words', async () => {
    render(<HrApp />);
    expect(await screen.findByLabelText('Alex Doe, clocked in')).toBeInTheDocument();
    expect(screen.getByLabelText('Sam Lee, clocked out')).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 clocked in now/)).toBeInTheDocument();
    // nothing animates on load
    expect(document.querySelector('.pc-stamp-in')).toBeNull();
  });

  it('stamps a card with motion only when a confirmed punch arrives', async () => {
    render(<HrApp />);
    await screen.findByLabelText('Alex Doe, clocked in');
    await act(async () => { announcePunch({ employeeId: 'e1', kind: 'IN', at: '2026-12-17T08:02:00Z' }); });
    await waitFor(() => expect(document.querySelector('.pc-stamp-in')).not.toBeNull());
  });

  it('switches rooms, keeps the first room mounted, and cycles sub-views', async () => {
    render(<HrApp />);
    await screen.findByTestId('panel-people');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Clock/ })); });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Clock');
    expect(screen.getByTestId('panel-clock')).toBeInTheDocument();
    // the Rack stays mounted (hidden), so it keeps its state
    expect(screen.getByTestId('panel-people').closest('[hidden]')).not.toBeNull();
    expect(screen.queryByTestId('panel-timeoff')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Time off' })); });
    expect(screen.getByTestId('panel-timeoff')).toBeInTheDocument();
    expect(screen.getByTestId('panel-clock').closest('[hidden]')).not.toBeNull();
  });

  it('registers 1-5 for the rooms and N for adding a person', async () => {
    render(<HrApp />);
    await screen.findByTestId('panel-people');
    expect(registered.filter((c) => /^[1-5]$/.test(c.keys)).map((c) => c.keys)).toEqual(['1', '2', '3', '4', '5']);
    await act(async () => { registered.find((c) => c.keys === '3')!.action(); });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Pay Window');
    expect(screen.getByText(/only calculates; it does not pay anyone/)).toBeInTheDocument();
    expect(registered.some((c) => c.keys === 'n')).toBe(true);
  });

  it('the Back Office holds paperwork, training, numbers, calculators and labour data', async () => {
    render(<HrApp />);
    await act(async () => { registered.find((c) => c.keys === '5')!.action(); });
    for (const l of ['Paperwork', 'Training', 'Numbers', 'Calculators', 'Labour data']) {
      expect(screen.getByRole('button', { name: l })).toBeInTheDocument();
    }
    expect(screen.getByTestId('panel-paperwork')).toBeInTheDocument();
  });

  it('says the rack is empty in words, with what to do next', async () => {
    lensRunMock.mockImplementation((_l: string, action: string) =>
      Promise.resolve(env(action === 'employee-list' ? { employees: [] } : { entries: [], timeZone: 'UTC' })));
    render(<HrApp />);
    expect(await screen.findByText(/The rack is empty. Add your first person/)).toBeInTheDocument();
  });
});
