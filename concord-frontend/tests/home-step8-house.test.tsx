/** Home step 8 (dossier 3, 15): a Household job shows in the one House list, imported once. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const calls: string[] = [];
const store: Array<Record<string, unknown>> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string, p: Record<string, unknown>) => {
    calls.push(name);
    if (name === 'maintenance-import') {
      for (const it of (p.items as Array<Record<string, string>>)) store.push({ id: 'm' + store.length, task: it.name, area: it.area, dueDate: it.dueDate, daysUntil: -2, overdue: true, intervalDays: 365, season: 'any', lastDone: '' });
      return { data: { ok: true, result: { imported: store.length } } };
    }
    if (name !== 'maintenance-list') return { data: { ok: false } };
    return { data: { ok: true, result: { reminders: store, count: store.length, overdueCount: store.length, upcomingCount: 0 } } };
  }),
}));
vi.mock('framer-motion', () => {
  const P = new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> });
  return { motion: P, AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

import { MaintenanceReminders } from '@/components/home-improvement/MaintenanceReminders';

describe('House jobs', () => {
  it('shows an older Household job in the one list, with days overdue', async () => {
    render(<MaintenanceReminders importFrom={[{ name: 'Service furnace', area: 'Basement', dueDate: '2026-12-15' }]} />);
    await waitFor(() => expect(screen.getByText('Service furnace')).toBeInTheDocument());
    expect(calls).toContain('maintenance-import');
    expect(screen.getByText(/2 days overdue/)).toBeInTheDocument();
  });
});
