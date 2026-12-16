/**
 * FIX-government-021: when online payment is not configured, the Pay
 * view must show an honest disabled control state beyond the banner —
 * a visibly disabled Pay button — not banner text alone.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (req: { action: string }) => {
    if (req.action === 'payments-list') {
      return { data: { result: { payments: [], stripeConfigured: false } } };
    }
    if (req.action === 'permits-list') return { data: { result: { permits: [] } } };
    if (req.action === 'fines-list') return { data: { result: { fines: [] } } };
    return { data: { result: {} } };
  }),
}));

vi.mock('@/components/payment/StripePaymentForm', () => ({ StripePaymentForm: () => null }));

import { PaymentsPanel } from '@/components/government/PaymentsPanel';

describe('PaymentsPanel unconfigured state (FIX-government-021)', () => {
  it('shows a disabled Pay control beyond the banner', async () => {
    render(<PaymentsPanel />);
    const banner = await screen.findByText(/Online payment is not configured/);
    expect(banner).toBeTruthy();
    const pay = screen.getByRole('button', { name: /Pay/ });
    expect(pay).toBeDisabled();
    expect(screen.getByText(/Card payment is unavailable/)).toBeTruthy();
  });
});
