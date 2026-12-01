/** CB-1451 FIX-debug-003 (completion) — the Create Alert Rule control
 * must be DISABLED while the threshold is missing (the note named it,
 * but the button stayed live and fired the backstop error), and a
 * form error must clear once a create succeeds. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null, TimelineView: () => null }));
vi.mock('@/components/debug/ProjectContext', () => ({
  useDebugProject: () => ({ projectId: 'p1' }),
}));

import { MetricsAndAlerts } from '@/components/debug/MetricsAndAlerts';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
const fail = (error: string) => Promise.resolve({ data: { ok: false, result: null, error } });

beforeEach(() => { lensRunMock.mockReset(); });

function router(createImpl: () => Promise<unknown>) {
  return (_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'metric-series') {
      return ok(input?.metric
        ? { metrics: ['cpu'], points: [{ at: '2026-11-13T00:00:00Z', value: 3 }], stats: { count: 1, avg: 3, min: 3, max: 3, latest: 3 } }
        : { metrics: ['cpu'], points: [], stats: null });
    }
    if (action === 'alert-list') return ok({ rules: [], count: 0, alerting: 0 });
    if (action === 'alert-create') return createImpl();
    return ok({});
  };
}

describe('debug-003 completion — threshold gates the control; success clears errors', () => {
  it('Create stays disabled with name+metric filled and threshold empty; enables when filled', async () => {
    lensRunMock.mockImplementation(router(() => ok({})));
    render(<MetricsAndAlerts />);
    const btn = await screen.findByRole('button', { name: /Create Alert Rule/ });
    fireEvent.change(screen.getByPlaceholderText('Rule name'), { target: { value: 'CPU high' } });
    fireEvent.change(screen.getByPlaceholderText('metric'), { target: { value: 'cpu' } });
    expect(await screen.findByText(/Add a threshold to create the rule/)).toBeTruthy();
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('threshold'), { target: { value: '90' } });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
  });

  it('a failed create error clears after a later successful create', async () => {
    let attempt = 0;
    lensRunMock.mockImplementation(router(() => (++attempt === 1 ? fail('Rule create failed') : ok({}))));
    render(<MetricsAndAlerts />);
    const btn = await screen.findByRole('button', { name: /Create Alert Rule/ });
    const fill = () => {
      fireEvent.change(screen.getByPlaceholderText('Rule name'), { target: { value: 'CPU high' } });
      fireEvent.change(screen.getByPlaceholderText('metric'), { target: { value: 'cpu' } });
      fireEvent.change(screen.getByPlaceholderText('threshold'), { target: { value: '90' } });
    };
    fill();
    fireEvent.click(btn);
    expect(await screen.findByText('Rule create failed')).toBeTruthy();
    fill();
    fireEvent.click(btn);
    await waitFor(() => expect(screen.queryByText('Rule create failed')).toBeNull());
  });
});
