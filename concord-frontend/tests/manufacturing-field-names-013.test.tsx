/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-manufacturing-013 (post-queue) — FIXER-AUTHORED,
// flagged per BUILDER-RULES-V1 §6 (tests/fixtures are read-only to the
// fixer; this file is offered as gate evidence).
//
// The suite's form fields had visible text labels but no accessible
// names: the shared Field helper rendered an unassociated <label> and
// an input carrying one junk id shared by all 36 fields; the selects'
// labels likewise never pointed at them; the Gantt row's reschedule
// select had no label at all. Fields now get unique ids with their
// labels associated, the selects' labels point at them, and the row
// select is named for its job. On the pristine suite getByLabelText
// finds none of these.
//
// Run: ./node_modules/.bin/vitest run tests/manufacturing-field-names-013.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async (_domain: string, action: string) => {
  if (action === 'schedule-gantt') {
    return { data: { ok: true, result: { jobs: [{ id: 'job1', name: 'B6 Gantt Probe', resource: 'Line A', startAt: '2026-12-01T08:00:00.000Z', endAt: '2026-12-01T12:00:00.000Z', durationHours: 4, late: false, lateHours: 0 }], resources: ['Line A'], capacity: [], byResource: {}, lateJobs: 0 }, error: null } };
  }
  if (action === 'inventory-status') {
    return { data: { ok: true, result: { items: [], itemCount: 0, wipCount: 0, totalValue: 0 }, error: null } };
  }
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import ShopFloorSuite from '@/components/manufacturing/ShopFloorSuite';

describe('FIX-manufacturing-013 — suite fields have accessible names', () => {
  it('Scheduling: Field inputs, selects and the row reschedule select are named', async () => {
    render(<ShopFloorSuite />);
    fireEvent.click(await screen.findByRole('button', { name: /gantt schedule/i }));
    expect(await screen.findByLabelText('Job / product')).toBeInTheDocument();
    expect(screen.getByLabelText('Resource')).toBeInTheDocument();
    expect(screen.getByLabelText('Priority (1=high)')).toBeInTheDocument();
    expect(await screen.findByLabelText('Resource for B6 Gantt Probe')).toBeInTheDocument();
  });

  it('Inventory: SKU + Name fields and the Kind select are named', async () => {
    render(<ShopFloorSuite />);
    fireEvent.click(await screen.findByRole('button', { name: /wip inventory/i }));
    // SKU names two fields on this tab (upsert + allocate) — both named.
    expect((await screen.findAllByLabelText('SKU')).length).toBe(2);
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Kind')).toBeInTheDocument();
  });
});
