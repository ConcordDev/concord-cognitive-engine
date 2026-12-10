// FIX-agriculture-007 pin — each Records tab filters on
// its own relevant field; non-Crops tabs no longer list
// crop lifecycle statuses.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false, isError: false, error: null, isSeeding: false,
    refetch: vi.fn(), create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@/lib/hooks/useDensity', () => ({ useDensity: () => ({ tokens: { gapPx: 16 } }) }));
vi.mock('@/components/agriculture/FarmDeskContext', () => ({
  useFarmDesk: () => ({ handleAction: vi.fn() }),
}));
vi.mock('@/components/ui/DensityToggle', () => ({ DensityToggle: () => null }));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));

import { RecordsPanel } from '@/components/agriculture/RecordsPanel';

describe('FIX-agriculture-007 — relevant filters per tab', () => {
  it('livestock filters by species, not crop statuses', () => {
    render(<RecordsPanel kind="livestock" />);
    const select = screen.getByLabelText('Filter by species') as HTMLSelectElement;
    const labels = [...select.options].map((o) => o.textContent);
    expect(labels).toContain('Cattle');
    expect(labels).not.toContain('Planted');
    expect(labels).not.toContain('Harvested');
  });

  it('crops keeps the crop status filter', () => {
    render(<RecordsPanel kind="crops" />);
    const select = screen.getByLabelText('Filter by status') as HTMLSelectElement;
    const labels = [...select.options].map((o) => o.textContent);
    expect(labels).toContain('Planted');
    expect(labels).toContain('All statuses');
  });
});
