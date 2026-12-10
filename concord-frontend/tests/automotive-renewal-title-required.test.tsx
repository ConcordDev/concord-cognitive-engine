// FIX-automotive-005 scoped leg: clearing a renewal title saved with no
// refusal (the kind stood in as the title). The form now refuses a blank
// title by name and sends no update.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { AdvancedToolsPanel } from '@/components/automotive/AdvancedToolsPanel';

const RENEWAL = {
  id: 'ren-1', vehicleId: 'veh-1', kind: 'insurance', title: 'Policy',
  provider: '', policyNumber: '', renewalDate: '2030-01-01', premium: null,
  coverageLimitMiles: null, reminderDays: 30, status: 'active',
  daysRemaining: 100, milesRemaining: null,
};

describe('renewal title required', () => {
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'vehicles-list') return { data: { ok: true, result: { vehicles: [{ id: 'veh-1', name: 'Truck', odometer: 12000 }] } } };
      if (action === 'renewals-list') return { data: { ok: true, result: { renewals: [RENEWAL] } } };
      return { data: { ok: true, result: {} } };
    });
  });

  it('refuses a cleared title by name and sends no update', async () => {
    render(<AdvancedToolsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /renewals/i }));
    fireEvent.click(await screen.findByRole('button', { name: /edit renewal/i }));
    const title = await screen.findByDisplayValue('Policy');
    fireEvent.change(title, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Title required')).toBeTruthy();
    expect(lensRun.mock.calls.some((c) => c[1] === 'renewals-update')).toBe(false);
  });
});
