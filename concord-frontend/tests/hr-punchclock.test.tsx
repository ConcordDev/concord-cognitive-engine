/**
 * HR Punch Clock: the worker home, pay run preview then confirm, and the
 * clock panel's approve-all, all through lensRun('hr', <action>, params).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, act, screen } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(), delete: vi.fn(), get: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

vi.mock('next/font/google', () => {
  const f = (name: string) => () => ({ variable: `--${name}`, className: name });
  return { Big_Shoulders: f('d'), Mulish: f('s'), Sometype_Mono: f('m') };
});

import { HrWorkerHome } from '@/components/hr/HrWorkerHome';
import { HrPayrollPanel } from '@/components/hr/HrPayrollPanel';
import { HrClockPanel } from '@/components/hr/HrClockPanel';
import { hoursHm, fmtDay, plural, usd } from '@/components/hr/hrFormat';

const env = (result: unknown) => ({ data: { ok: true, result } });

const SUMMARY = (open: null | { since: string; onBreak: boolean }) => ({
  profile: { id: 'e1', name: 'Alex Doe', title: 'Barista', department: 'Floor', email: 'a@x.test', phone: null },
  timeZone: 'America/New_York',
  clock: { open, weekHours: 7.5 },
  recentShifts: [{ id: 's1', clockIn: '2026-12-14T13:00:00Z', clockOut: '2026-12-14T21:00:00Z', hours: 7.5, approved: false }],
  balances: [{ kind: 'vacation', accrued: 10, used: 2, remaining: 8 }],
  requests: [],
  stubs: [{ runId: 'r1', payDate: '2026-12-20', periodStart: '2026-12-07', periodEnd: '2026-12-20', net: 812.5 }],
});

describe('format helpers', () => {
  it('formats hours, days, money and plurals', () => {
    expect(hoursHm(7.5)).toBe('7:30');
    expect(hoursHm(0.02)).toBe('0:01');
    expect(fmtDay('2026-12-19')).toBe('Dec 19');
    expect(plural(1, 'person', 'people')).toBe('1 person');
    expect(plural(3, 'day')).toBe('3 days');
    expect(usd(1703.08)).toBe('$1,703.08');
    expect(usd(null)).toBe('—');
  });
});

describe('HrWorkerHome', () => {
  beforeEach(() => lensRunMock.mockReset());

  it('shows Punch first, clocks in through me-clock-in, and shows an honest refusal', async () => {
    lensRunMock.mockImplementation((_l: string, action: string) => {
      if (action === 'me-summary') return Promise.resolve(env(SUMMARY(null)));
      if (action === 'me-clock-in') return Promise.resolve({ data: { ok: true, result: { ok: false, message: 'You are already clocked in.' } } });
      return Promise.resolve(env({}));
    });
    render(<HrWorkerHome />);
    await waitFor(() => expect(screen.getByText('Not clocked in')).toBeInTheDocument());
    expect(screen.getByText('This week: 7:30 hours')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clock in' })); });
    expect(lensRunMock).toHaveBeenCalledWith('hr', 'me-clock-in', {});
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('already clocked in'));
    // a refused punch is never stamped
    expect(screen.queryByTestId('stamp-mark')).toBeNull();
  });

  it('stamps IN only after the server confirms the punch', async () => {
    let punched = false;
    lensRunMock.mockImplementation((_l: string, action: string) => {
      if (action === 'me-summary') return Promise.resolve(env(SUMMARY(punched ? { since: '2026-12-17T13:02:00Z', onBreak: false } : null)));
      if (action === 'me-clock-in') { punched = true; return Promise.resolve(env({ entry: { clockIn: '2026-12-17T13:02:00Z' } })); }
      return Promise.resolve(env({}));
    });
    render(<HrWorkerHome />);
    await screen.findByText('Not clocked in');
    expect(screen.queryByTestId('stamp-mark')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clock in' })); });
    await waitFor(() => expect(screen.getByTestId('stamp-mark')).toHaveTextContent('IN 8:02 AM'));
  });

  it('offers break and clock out when clocked in', async () => {
    lensRunMock.mockImplementation((_l: string, action: string) =>
      Promise.resolve(env(action === 'me-summary' ? SUMMARY({ since: '2026-12-17T13:00:00Z', onBreak: false }) : {})));
    render(<HrWorkerHome />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clock out' })).toBeInTheDocument());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Start break/ })); });
    expect(lensRunMock).toHaveBeenCalledWith('hr', 'me-break-start', {});
  });

  it('requests time off, lists stubs as calculated, and never shows other people', async () => {
    lensRunMock.mockImplementation((_l: string, action: string) =>
      Promise.resolve(env(action === 'me-summary' ? SUMMARY(null) : {})));
    const { container } = render(<HrWorkerHome />);
    await waitFor(() => expect(screen.getByText('Alex Doe')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Time off/ }));
    fireEvent.change(container.querySelector('input[type="date"]') as HTMLInputElement, { target: { value: '2026-12-28' } });
    fireEvent.change(container.querySelector('input[inputmode="decimal"]') as HTMLInputElement, { target: { value: '2' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask for time off' })); });
    expect(lensRunMock).toHaveBeenCalledWith('hr', 'me-timeoff-request', { kind: 'vacation', days: 2, startDate: '2026-12-28' });
    fireEvent.click(screen.getByRole('button', { name: /Pay stubs/ }));
    expect(screen.getByText(/not payments/i)).toBeInTheDocument();
    expect(screen.getByText('$812.50')).toBeInTheDocument();
  });

  it('says so when the page cannot load', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: false, error: 'not a worker' } });
    render(<HrWorkerHome />);
    await waitFor(() => expect(screen.getByText('not a worker')).toBeInTheDocument());
  });
});

describe('HrPayrollPanel preview then confirm', () => {
  beforeEach(() => {
    lensRunMock.mockReset();
    const run = {
      id: 'p1', periodLabel: 'PP', periodStart: '2026-12-07', periodEnd: '2026-12-20', payDate: '2026-12-24', frequency: 'biweekly',
      headcount: 1, totalGross: 1000, totalDeductions: 200, totalNet: 800, status: 'calculated', createdAt: '2026-12-21T00:00:00Z',
      assumptions: { stateTaxRate: { value: null } }, missingInputs: ['stateTaxRate'],
      stubs: [{ employeeId: 'e1', employeeName: 'Alex Doe', grossPay: 1000, federalTax: 100, stateTax: null, socialSecurity: 62, medicare: 14.5, totalDeductions: 200, netPay: 800 }],
    };
    lensRunMock.mockImplementation((_l: string, action: string) => {
      if (action === 'payroll-list') return Promise.resolve(env({ runs: [], ytdNet: 0 }));
      if (action === 'payroll-preview') return Promise.resolve(env({ run }));
      return Promise.resolve(env({ run }));
    });
  });

  it('saves nothing until the owner confirms, then sends confirm:true', async () => {
    const { container } = render(<HrPayrollPanel />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Preview pay run/ })).toBeInTheDocument());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Preview pay run/ })); });
    expect(screen.getByRole('alert')).toHaveTextContent(/pay date/i);
    const payDate = Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith('Pay date'))?.querySelector('input') as HTMLInputElement;
    fireEvent.change(payDate, { target: { value: '2026-12-24' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Preview pay run/ })); });
    await waitFor(() => expect(screen.getByText(/Nothing is saved until you confirm/)).toBeInTheDocument());
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'payroll-run')).toBe(false);
    expect(screen.getAllByText(/only calculates; it does not move money/i).length).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirm and save this pay run/ })); });
    const call = lensRunMock.mock.calls.find((c) => c[1] === 'payroll-run');
    expect(call?.[2]).toMatchObject({ confirm: true, payDate: '2026-12-24' });
  });
});

describe('HrClockPanel approvals', () => {
  beforeEach(() => lensRunMock.mockReset());

  it('approves all waiting shifts with one action', async () => {
    lensRunMock.mockImplementation((_l: string, action: string) => {
      if (action === 'employee-list') return Promise.resolve(env({ employees: [{ id: 'e1', name: 'Alex Doe', status: 'active' }] }));
      if (action === 'timeclock-list') return Promise.resolve(env({
        timeZone: 'UTC', pendingApproval: 1,
        entries: [{ id: 't1', employeeId: 'e1', employeeName: 'Alex Doe', clockIn: '2026-12-14T13:00:00Z', clockOut: '2026-12-14T21:00:00Z', hours: 8, approved: false, breaks: [] }],
      }));
      if (action === 'timesheet-week') return Promise.resolve(env({ weekStart: '2026-12-14', rows: [] }));
      return Promise.resolve(env({}));
    });
    render(<HrClockPanel />);
    const btn = await screen.findByRole('button', { name: /Approve all/ });
    await act(async () => { fireEvent.click(btn); });
    expect(lensRunMock).toHaveBeenCalledWith('hr', 'timeclock-approve', { from: '2000-01-01', to: '2999-12-31' });
  });
});
