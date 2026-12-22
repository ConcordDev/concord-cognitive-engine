/** Home step 9 (dossier 10): groceries and project items sit in one list under two sections. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => {
    if (name === 'shopping-list') {
      const base = { qty: 1, vendor: '', vendorUrl: '', priceHistory: [], purchased: false, createdAt: '' };
      return { data: { ok: true, result: { count: 2, totalCost: 43, remainingCost: 43, purchasedCount: 0, items: [
        { ...base, id: 'a', name: 'Milk', price: 3, lineTotal: 3, section: 'groceries' },
        { ...base, id: 'b', name: 'Brackets', price: 40, lineTotal: 40, section: 'project', projectId: 'p1' },
      ] } } };
    }
    if (name === 'project-list') return { data: { ok: true, result: { projects: [{ id: 'p1', name: 'Shelf' }] } } };
    return { data: { ok: false } };
  }),
}));
vi.mock('framer-motion', () => {
  const P = new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> });
  return { motion: P, AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

import { ShoppingList } from '@/components/home-improvement/ShoppingList';

describe('Shopping list', () => {
  it('shows groceries and project materials under their own headings', async () => {
    render(<ShoppingList />);
    await waitFor(() => expect(screen.getByText('Milk')).toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'Groceries' })).toHaveTextContent('Milk');
    expect(screen.getByRole('region', { name: 'Project materials' })).toHaveTextContent('Brackets');
  });
});
