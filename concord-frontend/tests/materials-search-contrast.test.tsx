/**
 * FIX-materials-012: the materials search placeholder measured
 * 3.74:1 in the dark theme, below the 4.5:1 AA floor. The input
 * carries the AA-passing placeholder tone (gray-400, ~7.3:1 on the
 * panel background).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) },
  ),
}));

import { MaterialsLibraryPanel } from '@/components/materials/MaterialsLibraryPanel';

describe('materials search placeholder contrast (FIX-materials-012)', () => {
  it('uses the AA-passing placeholder tone', () => {
    render(<MaterialsLibraryPanel />);
    const input = screen.getByPlaceholderText('Search...');
    expect(input.className).toContain('placeholder:text-gray-400');
  });
});
