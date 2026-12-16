// FIX-welding-001 scoped leg: the "PQR number (auto)" field stayed empty.
// The field now shows the number the server will assign when left blank.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { actionOf } from './helpers/exercise';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/components/viz', () => ({ ChartKit: ({ data }: { data?: unknown[] }) => <div>chart:{data?.length ?? 0}</div> }));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
afterEach(() => cleanup());
beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const action = actionOf(a);
    const result = action === 'pqr-list'
      ? { pqr: [{ id: 'q1', pqrNumber: 'PQR-001', wpsNumber: 'WPS-1', process: 'SMAW', baseMetal: 'mild-steel', code: 'AWS D1.1', welder: 'Ann' }] }
      : { jobs: [], estimates: [], invoices: [], wps: [], certs: [], alerts: [], photos: [], byStage: {}, results: [], days: [], unscheduled: [], crewLoad: {} };
    return { data: { ok: true, result } };
  });
});

describe('welding PQR auto number', () => {
  it('shows the next auto PQR number in the field instead of leaving it empty', async () => {
    const { WeldingOperations } = await import('@/components/welding/WeldingOperations');
    render(<WeldingOperations />);
    await settle();
    const wpsTab = screen.getAllByRole('button').find((x) => (x.textContent || '').trim() === 'WPS');
    if (wpsTab) await act(async () => { fireEvent.click(wpsTab); await new Promise((r) => setTimeout(r, 25)); });
    const field = await screen.findByLabelText('PQR number');
    expect((field as HTMLInputElement).value).toBe('PQR-002');
    // GB-1831: clearing the field stays empty, and a custom number types clean.
    fireEvent.change(field, { target: { value: '' } });
    await settle();
    expect((field as HTMLInputElement).value).toBe('');
    fireEvent.change(field, { target: { value: 'PQR-CUSTOM' } });
    await settle();
    expect((field as HTMLInputElement).value).toBe('PQR-CUSTOM');
  });
});
