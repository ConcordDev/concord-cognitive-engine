/**
 * HR Clock, Time off and People panels: every server read is guarded. A CSV
 * download happens only when the server answered ok with a body, an invite is
 * shown only when the server returned a token, and an error answer shows the
 * server's words instead of a broken screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

type Answer = { data: { ok: boolean; result?: unknown; error?: string; message?: string } };
const routes: Record<string, (input: Record<string, unknown>) => Answer> = {};
const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
const lensRunMock = vi.fn(async (_d: string, action: string, input: Record<string, unknown> = {}) => {
  calls.push({ action, input });
  const h = routes[action];
  return h ? h(input) : { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(), delete: vi.fn(), get: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
  lensRun: (d: string, a: string, i: Record<string, unknown>) => lensRunMock(d, a, i),
}));

const downloadFile = vi.fn();
vi.mock('@/components/hr/hrFormat', async (orig) => ({
  ...(await orig<typeof import('@/components/hr/hrFormat')>()),
  downloadFile: (...a: unknown[]) => downloadFile(...a),
}));

import { HrClockPanel, zonedToIso } from '@/components/hr/HrClockPanel';
import { HrTimeOffPanel } from '@/components/hr/HrTimeOffPanel';
import { HrPeoplePanel } from '@/components/hr/HrPeoplePanel';

const ok = (result: unknown): Answer => ({ data: { ok: true, result } });
const fail = (error: string, message?: string): Answer => ({ data: { ok: false, error, message } });
const did = (action: string) => calls.filter((c) => c.action === action);

const ALEX = { id: 'e1', name: 'Alex Doe', title: 'Barista', department: 'Floor', managerId: null, email: null, salary: 0, employmentType: 'full_time', status: 'active', payType: 'hourly', hourlyRate: 18 };
const SAM = { id: 'e2', name: 'Sam Lee', title: null, department: 'Floor', managerId: null, email: null, salary: 50000, employmentType: 'full_time', status: 'terminated' };

beforeEach(() => {
  for (const k of Object.keys(routes)) delete routes[k];
  calls.length = 0;
  lensRunMock.mockClear();
  downloadFile.mockReset();
});

describe('HrClockPanel', () => {
  const entries = [
    { id: 'c1', employeeId: 'e1', employeeName: 'Alex Doe', clockIn: '2026-12-07T13:00:00Z', clockOut: '2026-12-07T21:00:00Z', hours: 8, note: null, approved: false, breakMinutes: 30, source: 'correction', correctionReason: 'forgot' },
    { id: 'c2', employeeId: 'e1', employeeName: 'Alex Doe', clockIn: '2026-12-06T13:00:00Z', clockOut: '2026-12-06T17:00:00Z', hours: 4, note: null, approved: true },
  ];
  beforeEach(() => {
    routes['employee-list'] = () => ok({ employees: [ALEX] });
    routes['timeclock-list'] = () => ok({ entries, timeZone: 'UTC', pendingApproval: 1 });
    routes['timesheet-week'] = () => ok({ weekStart: '2026-12-07', rows: [{ employeeId: 'e1', employeeName: 'Alex Doe', perDay: [8, 0, 0, 0, 0, 0, 0], total: 8, overtime: 0 }] });
  });

  it('downloads the CSV only when the server sends one', async () => {
    routes['timeclock-export'] = () => ok({ fileName: 'clock.csv', mime: 'text/csv', csv: 'a,b' });
    render(<HrClockPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /CSV/ }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('clock.csv', 'text/csv', 'a,b'));

    routes['timeclock-export'] = () => fail('nope');
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }));
    await waitFor(() => expect(did('timeclock-export')).toHaveLength(2));
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('punches in, approves shifts, and shows a refused punch in words', async () => {
    routes['clock-in'] = () => ok({ entry: { employeeId: 'e1', clockIn: '2026-12-08T13:00:00Z' } });
    render(<HrClockPanel />);
    fireEvent.change(await screen.findByLabelText('Person to punch'), { target: { value: 'e1' } });
    fireEvent.click(screen.getByRole('button', { name: /Clock in/ }));
    await waitFor(() => expect(did('clock-in')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: "Approve Alex Doe's shift" }));
    await waitFor(() => expect(did('timeclock-approve')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Approve all/ }));
    await waitFor(() => expect(did('timeclock-approve')).toHaveLength(2));

    routes['clock-in'] = () => fail('already_clocked_in', 'Alex is already clocked in.');
    fireEvent.click(screen.getByRole('button', { name: /Clock in/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Alex is already clocked in.');
  });

  it('handles an open shift: break and clock out', async () => {
    routes['timeclock-list'] = () => ok({ entries: [{ id: 'c9', employeeId: 'e1', employeeName: 'Alex Doe', clockIn: '2026-12-08T13:00:00Z', clockOut: null, hours: 0, note: null, onBreak: false }], timeZone: 'UTC', pendingApproval: 0 });
    routes['clock-out'] = () => ok({ entry: { employeeId: 'e1', clockOut: '2026-12-08T21:00:00Z' } });
    render(<HrClockPanel />);
    fireEvent.change(await screen.findByLabelText('Person to punch'), { target: { value: 'e1' } });
    fireEvent.click(screen.getByRole('button', { name: /Start break/ }));
    await waitFor(() => expect(did('break-start')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Clock out/ }));
    await waitFor(() => expect(did('clock-out')).toHaveLength(1));
  });

  it('adds a missed punch and changes the time zone', async () => {
    render(<HrClockPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a missed punch' }));
    fireEvent.click(screen.getByRole('button', { name: /Add shift/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Pick the person/);
    fireEvent.change(screen.getByLabelText('Missed punch person'), { target: { value: 'e1' } });
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-07' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '08:00' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '16:00' } });
    fireEvent.change(screen.getByLabelText('Why add this punch'), { target: { value: 'forgot' } });
    fireEvent.click(screen.getByRole('button', { name: /Add shift/ }));
    await waitFor(() => expect(did('timeclock-correct')).toHaveLength(1));
    expect(did('timeclock-correct')[0].input.clockIn).toBe('2026-12-07T08:00:00.000Z');

    routes['hr-settings-set'] = () => fail('bad_tz', 'That is not a time zone name.');
    fireEvent.change(screen.getByLabelText('Time zone name'), { target: { value: 'Mars/Base' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That is not a time zone name.');
  });

  it('turns a time typed in a zone into the right instant', () => {
    expect(zonedToIso('2026-07-01', '08:00', 'America/New_York')).toBe('2026-07-01T12:00:00.000Z');
    expect(zonedToIso('2026-07-01', '08:00', 'Not/AZone')).toBe('2026-07-01T08:00:00.000Z');
  });
});

describe('HrTimeOffPanel', () => {
  beforeEach(() => {
    routes['employee-list'] = () => ok({ employees: [ALEX] });
    routes['timeoff-list'] = () => ok({ requests: [
      { id: 't1', employeeId: 'e1', employeeName: 'Alex Doe', kind: 'vacation', startDate: '2026-12-20', endDate: '2026-12-21', days: 2, status: 'pending' },
      { id: 't2', employeeId: 'e1', employeeName: 'Alex Doe', employeeStatus: 'terminated', kind: 'sick', startDate: '2026-11-01', endDate: '2026-11-01', days: 1, status: 'approved' },
    ] });
  });

  it('downloads the CSV only when the server sends one', async () => {
    routes['timeoff-export'] = () => ok({ fileName: 'timeoff.csv', mime: 'text/csv', csv: 'x' });
    render(<HrTimeOffPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('timeoff.csv', 'text/csv', 'x'));
    routes['timeoff-export'] = () => ok({});
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(did('timeoff-export')).toHaveLength(2));
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('checks the request form, sends a request, shows balances and decides', async () => {
    routes['timeoff-balance'] = () => ok({ balances: [{ kind: 'vacation', accrued: 10, used: 2, remaining: 8 }] });
    const { container } = render(<HrTimeOffPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Request time off/ }));
    expect(await screen.findByText('Select an employee.')).toBeInTheDocument();
    const [who] = container.querySelectorAll('select');
    fireEvent.change(who, { target: { value: 'e1' } });
    fireEvent.click(screen.getByRole('button', { name: /Request time off/ }));
    expect(await screen.findByText('Days must be greater than zero.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Days'), { target: { value: '2' } });
    routes['timeoff-request'] = () => fail('Not enough vacation left.');
    fireEvent.click(screen.getByRole('button', { name: /Request time off/ }));
    expect(await screen.findByText('Not enough vacation left.')).toBeInTheDocument();
    routes['timeoff-request'] = () => ok({});
    fireEvent.click(screen.getByRole('button', { name: /Request time off/ }));
    await waitFor(() => expect(did('timeoff-request')).toHaveLength(2));

    const balanceSelect = container.querySelectorAll('select')[2];
    fireEvent.change(balanceSelect, { target: { value: 'e1' } });
    expect(await screen.findByText('8')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Approve Alex Doe's request" }));
    await waitFor(() => expect(did('timeoff-approve')[0].input).toEqual({ id: 't1', deny: false }));
    fireEvent.click(screen.getByRole('button', { name: "Deny Alex Doe's request" }));
    await waitFor(() => expect(did('timeoff-approve')[1].input).toEqual({ id: 't1', deny: true }));
    expect(screen.getByText(/\(Former\)/)).toBeInTheDocument();
  });

  it('shows a load failure in words', async () => {
    routes['timeoff-list'] = () => fail('Time off is unavailable.');
    render(<HrTimeOffPanel />);
    expect(await screen.findByText('Time off is unavailable.')).toBeInTheDocument();
  });
});

describe('HrPeoplePanel', () => {
  beforeEach(() => {
    routes['employee-list'] = (i) => ok({ employees: i.includeInactive ? [ALEX, SAM] : [ALEX] });
    routes['org-chart'] = () => ok({ chart: [{ id: 'e1', name: 'Alex Doe', title: 'Barista', department: 'Floor', reports: [] }] });
    routes['worker-access-list'] = () => ok({ people: [] });
    routes['onboarding-list'] = () => ok({ tasks: [{ id: 'o1', task: 'Sign W-4', done: false }] });
    routes['hr-document-list'] = () => ok({ documents: [{ id: 'd1', title: 'Offer', kind: 'file', file: { name: 'offer.pdf', mime: 'application/pdf', sizeBytes: 10 } }] });
  });

  it('exports people only when the server sends a CSV', async () => {
    routes['employee-export'] = () => ok({ fileName: 'people.csv', mime: 'text/csv', csv: 'n' });
    render(<HrPeoplePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Export/ }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('people.csv', 'text/csv', 'n'));
    routes['employee-export'] = () => fail('nope');
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    await waitFor(() => expect(did('employee-export')).toHaveLength(2));
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('previews and imports a CSV', async () => {
    routes['employee-import'] = (i) => i.commit
      ? ok({ added: 1, skipped: 1 })
      : ok({ rows: [{ row: 1, name: 'Kim', ok: true }, { row: 2, name: '', ok: false, error: 'name required' }] });
    render(<HrPeoplePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Import/ }));
    fireEvent.change(screen.getByLabelText('People CSV'), { target: { value: 'name\nKim\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add these people' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Add these people' }));
    await waitFor(() => expect(did('employee-import').map((c) => c.input.commit)).toEqual([false, true]));
    await waitFor(() => expect(screen.queryByLabelText('People CSV')).toBeNull());
  });

  it('adds an employee and shows a refused add in words', async () => {
    render(<HrPeoplePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Add employee|Add person|^Add$/ }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Kim' } });
    fireEvent.change(screen.getByLabelText('Hourly rate'), { target: { value: 'abc' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add employee' }).at(-1)!);
    expect(await screen.findByText('Pay must be a number from 0 up.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hourly rate'), { target: { value: '18' } });
    routes['employee-add'] = () => ({ data: { ok: false, error: 'bad', message: 'An hourly employee needs an hourly rate above 0.' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add employee' }).at(-1)!);
    expect(await screen.findByText('An hourly employee needs an hourly rate above 0.')).toBeInTheDocument();
    routes['employee-add'] = () => ok({ employee: { id: 'e3' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add employee' }).at(-1)!);
    await waitFor(() => expect(did('employee-add')).toHaveLength(2));
  });

  it('opens a person: invite only with a token, onboarding, documents, edit and offboard', async () => {
    render(<HrPeoplePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Alex Doe/ }));
    expect(await screen.findByText('Sign W-4')).toBeInTheDocument();

    routes['worker-invite-create'] = () => ok({});
    fireEvent.click(screen.getByRole('button', { name: /Make an invite link/ }));
    expect(await screen.findByText('Could not make the invite.')).toBeInTheDocument();
    routes['worker-invite-create'] = () => ok({ token: 'tok123', expiresAt: '2026-12-25T00:00:00Z' });
    fireEvent.click(screen.getByRole('button', { name: /Make an invite link/ }));
    expect(await screen.findByText(/invite=tok123/)).toBeInTheDocument();

    routes['onboarding-template-apply'] = () => fail('no_start', 'Add a start date first.');
    fireEvent.click(screen.getByRole('button', { name: 'Add the standard checklist' }));
    expect(await screen.findByText('Add a start date first.')).toBeInTheDocument();
    routes['onboarding-template-apply'] = () => ok({ added: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Add the standard checklist' }));
    await waitFor(() => expect(did('onboarding-template-apply')).toHaveLength(2));

    fireEvent.change(screen.getByLabelText('New onboarding task'), { target: { value: 'Badge' } });
    fireEvent.keyDown(screen.getByLabelText('New onboarding task'), { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('Document name'), { target: { value: 'Note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(did('hr-document-add')).toHaveLength(1));

    routes['hr-document-get'] = () => ok({ fileName: 'offer.pdf', mime: 'application/pdf', contentBase64: 'QQ==' });
    fireEvent.click(screen.getByRole('button', { name: /offer\.pdf/ }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('offer.pdf', 'application/pdf', 'QQ==', true));
    routes['hr-document-get'] = () => fail('gone');
    fireEvent.click(screen.getByRole('button', { name: /offer\.pdf/ }));
    await waitFor(() => expect(did('hr-document-get')).toHaveLength(2));
    expect(downloadFile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Edit employee' }));
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Email needs a name and a domain/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'alex@example.com' } });
    routes['employee-update'] = () => ok({ employee: { ...ALEX, email: 'alex@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Employee record saved.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Offboard employee' }));
    routes['employee-offboard'] = () => ok({});
    fireEvent.click(screen.getByRole('button', { name: 'Confirm offboard' }));
    await waitFor(() => expect(did('employee-offboard')).toHaveLength(1));
  });

  it('rehires a former employee and switches to the org chart', async () => {
    routes['employee-offboard'] = () => ok({ employee: { ...SAM, status: 'active' } });
    render(<HrPeoplePanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rehire' }));
    await waitFor(() => expect(did('employee-offboard')[0].input).toEqual({ id: 'e2', rehire: true }));
    fireEvent.click(screen.getByRole('button', { name: /Org/ }));
    await waitFor(() => expect(screen.queryByLabelText('Search directory')).toBeNull());
  });
});
