import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
let refills: Array<Record<string, unknown>> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (a: string, b: string, c: Record<string, unknown>) => {
    calls.push({ action: b, input: c });
    if (b === 'med-list') return { data: { ok: true, result: { medications: [{ id: 'm1', name: 'Amoxicillin', strength: '250 mg', quantity: 10, refillsRemaining: 2 }] } } };
    if (b === 'refill-list') return { data: { ok: true, result: { refills } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { ChartMedications } from '@/components/healthcare/ChartMedications';

describe('chart Medications tab', () => {
  beforeEach(() => { calls.length = 0; refills = []; });
  it('reads the shared list for this person only', async () => {
    render(<ChartMedications patientId="p1" role="my" />);
    expect(await screen.findByText('Amoxicillin')).toBeTruthy();
    expect(calls.filter((c) => c.action === 'med-list').every((c) => c.input.personId === 'p1')).toBe(true);
  });
  it('My Health requests and cancels; it has no approve or deny', async () => {
    const { rerender } = render(<ChartMedications patientId="p1" role="my" />);
    fireEvent.click(await screen.findByText('Request refill'));
    await waitFor(() => expect(calls.some((c) => c.action === 'refill-request' && c.input.medId === 'm1')).toBe(true));
    refills = [{ id: 'r1', medId: 'm1', medName: 'Amoxicillin', status: 'requested', requestedAt: '2026-12-18' }];
    rerender(<ChartMedications patientId="p2" role="my" />);
    fireEvent.click(await screen.findByText('Cancel request'));
    await waitFor(() => expect(calls.some((c) => c.action === 'refill-update' && c.input.status === 'cancelled')).toBe(true));
    expect(screen.queryByText('Approve')).toBeNull();
  });
  it('Clinic approves or denies an open request and cannot request one', async () => {
    refills = [{ id: 'r1', medId: 'm1', medName: 'Amoxicillin', status: 'requested', requestedAt: '2026-12-18' }];
    render(<ChartMedications patientId="p1" role="clinic" />);
    fireEvent.click(await screen.findByText('Approve'));
    await waitFor(() => expect(calls.some((c) => c.action === 'refill-update' && c.input.status === 'processing')).toBe(true));
    expect(screen.getByText('Deny')).toBeTruthy();
    expect(screen.queryByText('Request refill')).toBeNull();
  });
});
