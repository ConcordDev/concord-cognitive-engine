/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-schema-004 — "Registry has no search, filter, or sort"
 * (expected: a control matching 'Search schemas'). Build-time
 * reconciliation of two live walks: the search input and sort
 * select existed in code all along, but the row was gated on
 * registry.length > 1 — B6's walk (exactly one seeded schema on
 * builder06) found no controls, B11's walk (a fuller registry)
 * found search + sort present and only a separate filter absent.
 * Both readings were true for their account state. The row now
 * renders whenever the registry is non-empty. On the pristine
 * panel a one-schema registry shows no 'Search schemas' control
 * and this test fails.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const ONE_SCHEMA = [{
  id: 'sch_probe', name: 'b6_w5_probe', description: 'probe schema',
  latestVersion: '1.0.1', fieldCount: 3, versionCount: 2,
  updatedAt: '2026-11-29T00:00:00Z',
}];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, macro: string) => {
    if (macro === 'registryList') return { data: { ok: true, result: { schemas: ONE_SCHEMA } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { SchemaWorkbench } from '@/components/schema/SchemaWorkbench';

describe('FIX-schema-004 — Registry search exists on a one-schema registry', () => {
  it('renders Search schemas and Sort schemas with a single registered schema', async () => {
    render(<SchemaWorkbench />);
    expect(await screen.findByText('b6_w5_probe')).toBeTruthy();
    expect(screen.getByLabelText('Search schemas')).toBeTruthy();
    expect(screen.getByLabelText('Sort schemas')).toBeTruthy();
  });

  it('the search actually filters: a non-matching query reaches the no-match state', async () => {
    render(<SchemaWorkbench />);
    const input = await screen.findByLabelText('Search schemas');
    fireEvent.change(input, { target: { value: 'zzz-no-match' } });
    expect(await screen.findByText(/No schemas match/)).toBeTruthy();
    expect(screen.queryByText('b6_w5_probe')).toBeNull();
  });
});
