// FIX-trades-008: the status filter combobox carries an accessible name.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  apiHelpers: {},
  lensRun: vi.fn(async () => ({ data: { result: { jobs: [] } } })),
}));

import ProjectDeskPanel from '@/components/trades/ProjectDeskPanel';

describe('FIX-trades-008 status filter accessible name', () => {
  it('the status filter combobox is named "Filter by status"', async () => {
    render(<ProjectDeskPanel />);
    const box = await screen.findByRole('combobox', { name: 'Filter by status' });
    expect(box).toBeTruthy();
    expect(box.tagName).toBe('SELECT');
  });
});
