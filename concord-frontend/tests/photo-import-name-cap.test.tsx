/** CB-1451 FIX-photography-006 — the lens page's Import-a-roll name field
 * caps at 120 in the field (the sweep fix capped a different panel). */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun, apiPost } = vi.hoisted(() => ({ lensRun: vi.fn(), apiPost: vi.fn() }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/DTUExportButton', () => ({
  DTUExportButton: () => React.createElement('button', null, 'x'),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
  api: { post: (...args: unknown[]) => apiPost(...args) },
}));

import PhotographyLens from '@/app/lenses/photography/page';

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: { shoots: [], count: 0 }, error: null } });
});

describe('photography-006 — import name cap', () => {
  it('the import form name field carries maxLength 120', async () => {
    const view = render(<PhotographyLens />);
    fireEvent.click(await view.findByRole('button', { name: 'Import a roll' }));
    const field = await view.findByTestId('ph-name');
    expect(field).toHaveAttribute('maxlength', '120');
  });
});
