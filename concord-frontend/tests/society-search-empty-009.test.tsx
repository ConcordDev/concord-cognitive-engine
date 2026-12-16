/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-society-009, panel leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// A completed catalog search with zero matches rendered nothing at
// all — indistinguishable from a search that never ran (the walk's
// "exact-name search renders nothing visible" leg; the server-side
// scan-window leg is gated in
// server/tests/society-catalog-scan-009.test.js). The picker now
// remembers the completed query and renders an honest empty state
// naming it. On the pristine panel no such note exists.
//
// Run: ./node_modules/.bin/vitest run tests/society-search-empty-009.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async (_domain: string, action: string) => {
  if (action === 'wb-indicator-search') {
    return { data: { ok: true, result: { query: 'population, total', matches: [], count: 0 }, error: null } };
  }
  if (action === 'wb-common-indicators') {
    return { data: { ok: true, result: { indicators: {} }, error: null } };
  }
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null, MapView: () => null }));

import { DataExplorer } from '@/components/society/DataExplorer';

describe('FIX-society-009 — a fruitless catalog search says so', () => {
  it('the empty state names the searched query', async () => {
    render(<DataExplorer />);
    const box = await screen.findByLabelText('Search indicator catalog');
    fireEvent.change(box, { target: { value: 'population, total' } });
    fireEvent.click(screen.getByRole('button', { name: /^search$/i }));
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent(/no indicators match/i);
    expect(note).toHaveTextContent(/population, total/i);
  });
});
