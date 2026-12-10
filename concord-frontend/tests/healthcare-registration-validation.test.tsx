// FIX-healthcare-001: a blank patient registration refuses by name.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { PatientsPanel } from '@/components/healthcare/PatientsPanel';

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: { patients: [] } } });
});

describe('patient registration validation', () => {
  it('blank submit shows the required-names refusal', async () => {
    render(<PatientsPanel onSelect={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /New/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Register patient' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('First and last name are required to register a patient.');
    expect(lensRun.mock.calls.some((c) => (c[0] as { action?: string })?.action === 'patients-create')).toBe(false);
  });
});
