// §6-flagged fixer-authored gate for FIX-welding-009 (B6).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runDomainMock = vi.fn();
const lensRunMock = vi.fn();

vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomainMock(...a) } },
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
afterEach(() => cleanup());

beforeEach(() => {
  runDomainMock.mockReset();
  lensRunMock.mockReset();
  runDomainMock.mockImplementation(async (_d: unknown, action: string) => {
    if (action === 'preheatCalculator') return { data: { ok: true, result: { carbonEquivalent: 0.497, thickness: '25mm', hydrogen: 'low', recommendedPreheatC: 100, interpassMaxC: 250, band: 'moderate CE — 100°C', basis: 'AWS D1.1 §3.7' } } };
    if (action === 'consumableEstimate') return { data: { ok: true, result: { jointType: 'fillet', process: 'MIG', thickness: '6mm', length: '1000mm', crossSectionMm2: 18, weldMetalKg: 0.14, efficiency: 0.95, fillerKg: 0.15, fillerRatePerKg: 12, fillerCost: 1.8 } } };
    if (action === 'costEstimate') return { data: { ok: true, result: { laborHours: 4, laborRate: 45, laborCost: 180, fillerKg: 2, fillerRatePerKg: 12, fillerCost: 24, gasCost: 15, subtotal: 219, overheadPct: 10, overhead: 21.9, total: 240.9 } } };
    return { data: { ok: true, result: {} } };
  });
  lensRunMock.mockImplementation(async (_d: unknown, action: string, input: Record<string, unknown>) => {
    if (action === 'inspectionRecordAdd') return { data: { ok: true, result: { record: { id: 'insp_1', jobId: input.jobId, item: input.item, status: 'pass', inspector: input.inspector, createdAt: '2026-12-06T00:00:00.000Z' } } } };
    if (action === 'inspectionRecordList') return { data: { ok: true, result: { jobId: input.jobId, records: [{ id: 'insp_1', jobId: input.jobId, item: 'Visual inspection — surface cracks', status: 'pass', inspector: 'A. Welder', createdAt: '2026-12-06T00:00:00.000Z' }] } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('FIX-welding-009 new calculator panels', () => {
  it('shows preheat, consumable and cost panels and computes from the macros', async () => {
    const { WelderProcedures } = await import('@/components/welding/WelderProcedures');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WelderProcedures />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Preheat calculator')).toBeTruthy();
    expect(screen.getByText('Filler & consumable estimator')).toBeTruthy();
    expect(screen.getByText('Cost estimator')).toBeTruthy();
    expect(screen.getByText('Inspection records')).toBeTruthy();

    fireEvent.click(screen.getByText('Compute preheat'));
    await screen.findByText('100°C');
    fireEvent.click(screen.getByText('Estimate consumables'));
    await screen.findByText('0.15 kg');
    fireEvent.click(screen.getByText('Estimate cost'));
    await screen.findByText('$240.9');
  });

  it('saves an inspection record and lists it back', async () => {
    const { WelderProcedures } = await import('@/components/welding/WelderProcedures');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WelderProcedures />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByPlaceholderText('job_…'), { target: { value: 'job_1' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Visual inspection — surface cracks'), { target: { value: 'Visual inspection — surface cracks' } });
    fireEvent.click(screen.getByText('Save record'));
    await screen.findByText(/Record saved/);
    await screen.findByText(/Visual inspection — surface cracks/);
  });
});
