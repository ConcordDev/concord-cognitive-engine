import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { action: string; input: Record<string, unknown> };
const calls: Call[] = [];
let visits: Array<Record<string, unknown>> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (a: { action: string; input: Record<string, unknown> }) => {
    calls.push({ action: a.action, input: a.input });
    if (a.action === 'appointment-list') return { data: { ok: true, result: { appointments: visits } } };
    if (a.action === 'patients-list') return { data: { ok: true, result: { patients: [{ id: 'pt1', firstName: 'Pat', lastName: 'Lee' }] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { ClinicDay } from '@/components/healthcare/ClinicDay';

describe('Clinic day', () => {
  beforeEach(() => { calls.length = 0; visits = [{ id: 'v1', title: 'Visit', provider: 'Dr Moss', time: '09:00', date: '2027-03-01', personId: 'pt1', status: 'upcoming' }]; });
  it('groups the day by provider, names the patient, and can check in or mark a no-show', async () => {
    render(<ClinicDay />);
    expect(await screen.findByText('Dr Moss')).toBeTruthy();
    expect(screen.getAllByText('Lee, Pat').some((el) => el.tagName === 'SPAN')).toBe(true); // the visit row, not the dropdown option
    fireEvent.click(screen.getByText('Check in'));
    await waitFor(() => expect(calls.some((c) => c.action === 'appointment-check-in' && c.input.id === 'v1')).toBe(true));
    fireEvent.click(screen.getByText('No-show'));
    await waitFor(() => expect(calls.some((c) => c.action === 'appointment-update' && c.input.status === 'no_show')).toBe(true));
  });
  it('says plainly it is for training and demos, and asks for a patient before adding a visit', async () => {
    render(<ClinicDay />);
    expect(await screen.findByText(/For training and demos/)).toBeTruthy();
    fireEvent.click(screen.getByText('Add visit'));
    expect(await screen.findByText('Pick a patient first.')).toBeTruthy();
    expect(calls.some((c) => c.action === 'appointment-add')).toBe(false);
  });
});
