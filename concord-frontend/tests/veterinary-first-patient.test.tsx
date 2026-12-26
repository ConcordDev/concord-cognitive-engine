/// <reference types="@testing-library/jest-dom/vitest" />
/** An empty practice opens on its first patient, not the same three zeros twice. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { DashboardPanel } from '@/components/veterinary/DashboardPanel';

const dash = (patients: number) => ({ data: { ok: true, result: { patients, visits: 0, revenue: 0, bySpecies: {} } } });
beforeEach(() => lensRun.mockReset());

describe('Veterinary first screen', () => {
  it('an empty practice asks for the first patient and routes each step', async () => {
    lensRun.mockResolvedValue(dash(0));
    const onOpen = vi.fn();
    render(<DashboardPanel refreshKey={0} onOpen={onOpen} />);
    expect(await screen.findByTestId('vet-first-patient')).toHaveTextContent("Who's the first patient?");
    expect(screen.queryByText('Practice overview')).toBeNull();
    for (const name of [/Add a patient/, /Book an appointment/, /dose or fluid rate/]) fireEvent.click(screen.getByRole('button', { name }));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['Patients', 'Appointments', 'Calculators']);
  });

  it('one patient brings the overview back', async () => {
    lensRun.mockResolvedValue(dash(1));
    render(<DashboardPanel refreshKey={0} />);
    expect(await screen.findByText('Practice overview')).toBeInTheDocument();
    expect(screen.queryByTestId('vet-first-patient')).toBeNull();
  });
});
