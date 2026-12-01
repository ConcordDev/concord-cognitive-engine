/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-schema-003 — "Empty name leaves Create Schema disabled with no
 * message or hint" (expected: a visible hint that the name is
 * required). The Visual Editor's save button disables on TWO silent
 * conditions — empty schema name, zero named fields — and neither
 * was explained anywhere. A role="note" hint now sits beside the
 * button naming the blocking reason (the repos-007 form), tracking
 * whichever condition is unmet and clearing when the form can
 * submit. On the pristine panel no hint exists at any state and
 * this test fails.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, macro: string) => {
    if (macro === 'registryList') return { data: { ok: true, result: { schemas: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { SchemaWorkbench } from '@/components/schema/SchemaWorkbench';

describe('FIX-schema-003 — the disabled Create Schema button explains itself', () => {
  it('names the missing name, then the missing field, then clears', async () => {
    render(<SchemaWorkbench bare tab="editor" />);
    const button = await screen.findByRole('button', { name: /Create Schema/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('note').textContent).toMatch(/Give the schema a name/);

    fireEvent.change(screen.getByPlaceholderText(/Schema name/), { target: { value: 'b6_probe' } });
    expect(screen.getByRole('note').textContent).toMatch(/Name at least one field/);
    expect((button as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText('field name'), { target: { value: 'title' } });
    expect(screen.queryByRole('note')).toBeNull();
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});
