// §6-flagged fixer-authored gate for FIX-retail-010 (B6).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { customers: [], segments: null } } })),
}));

import { CustomersPanel } from '@/components/retail/CustomersPanel';

describe('FIX-retail-010 escape closes new customer form', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('Escape in the form closes it and returns focus to New customer', async () => {
    render(<CustomersPanel />);
    const toggle = await screen.findByLabelText('New customer');
    fireEvent.click(toggle);
    const name = await screen.findByLabelText('Name');
    fireEvent.keyDown(name, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull());
    expect(document.activeElement).toBe(toggle);
  });
});
