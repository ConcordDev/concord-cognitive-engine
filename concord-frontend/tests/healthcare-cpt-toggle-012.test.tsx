/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-healthcare-012, panel leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The CodeLookup panel was ICD-10 only. It now carries a code-system
// toggle: CPT/HCPCS switches the search to the healthcare.cpt-search
// macro and states the free table's limit (Level I CPT descriptions
// are AMA-licensed) under the header. On the pristine panel there is
// no toggle and this test fails. The server ranking + cpt-search legs
// are gated separately in
// server/tests/healthcare-code-search-012.test.js.
//
// Run: ./node_modules/.bin/vitest run tests/healthcare-cpt-toggle-012.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async (_arg: { action: string }) => ({
  data: { ok: true, result: { matches: [{ code: 'K0001', description: 'Standard wheelchair' }], source: 'ClinicalTables NLM HCPCS (CPT/HCPCS)' }, error: null },
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { CodeLookup } from '@/components/healthcare/CodeLookup';

describe('FIX-healthcare-012 — the lookup panel searches CPT/HCPCS too', () => {
  it('the toggle switches the macro and states the table limit', async () => {
    render(<CodeLookup />);
    fireEvent.click(screen.getByRole('button', { name: /cpt\/hcpcs/i }));
    expect(screen.getByText(/AMA-licensed/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/wheelchair/i), { target: { value: 'wheelchair' } });
    fireEvent.click(screen.getByRole('button', { name: /^search$/i }));

    expect(await screen.findByText('Standard wheelchair')).toBeInTheDocument();
    const call = lensRun.mock.calls.map((c) => c[0]).find((a) => a.action === 'cpt-search');
    expect(call).toBeTruthy();
    expect(call.input).toEqual({ q: 'wheelchair' });
  });
});
