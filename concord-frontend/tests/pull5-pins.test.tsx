// Pull-5 FE pin (CB-1451 REOPENED slice, B7):
//  - FIX-healthcare-007: the New patient form (an inline panel in
//    PatientsPanel, not a dialog) gains a Cancel control and closes on
//    Escape. On pristine bytes there is no Cancel button and Escape
//    leaves the form open, so both legs fail.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PatientsPanel } from '@/components/healthcare/PatientsPanel';

vi.mock('@/lib/api/client', () => ({
  lensRun: () => Promise.resolve({ data: { ok: true, result: { patients: [] } } }),
}));

describe('FIX-healthcare-007 — New patient form closes', () => {
  it('Escape closes the form while it is open', async () => {
    render(<PatientsPanel onSelect={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /New/ }));
    expect(screen.getByLabelText('First name')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByLabelText('First name')).toBeNull();
  });

  it('the form carries a Cancel control that closes it', async () => {
    render(<PatientsPanel onSelect={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /New/ }));
    expect(screen.getByLabelText('First name')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('First name')).toBeNull();
  });
});
