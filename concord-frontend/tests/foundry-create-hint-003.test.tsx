/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-foundry-003 (post-queue) — FIXER-AUTHORED, flagged
// per BUILDER-RULES-V1 §6 (tests/fixtures are read-only to the fixer;
// this file is offered as the ticket's gate evidence).
//
// Ticket: the world name truncates silently at 200 (maxLength, no
// counter anywhere) and a blank name leaves Create world disabled
// with no field-level hint. The panel now shows a live "n/200"
// counter beside the field and a role="note" hint naming the unmet
// condition while Create is blocked (the schema-003 / alliance-003
// forms). On the pristine panel neither exists and this test fails.
//
// Run: ./node_modules/.bin/vitest run tests/foundry-create-hint-003.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ total: 0, items: [], isLoading: false }),
}));

import { FoundryWorldsPanel } from '@/components/foundry/FoundryWorldsPanel';

describe('FIX-foundry-003 — name cap is visible, blank Create explains itself', () => {
  it('counter tracks the field to the cap; the hint clears once named', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { ok: true, worlds: [] }, error: null } });
    render(<FoundryWorldsPanel />);
    await screen.findByText(/build a world from scratch/i);

    const input = screen.getByLabelText(/new world name/i);
    const create = screen.getByRole('button', { name: /create world/i });

    // Blank: hint present and wired to the disabled button; counter 0/200.
    expect(screen.getByRole('note')).toHaveTextContent(/give the world a name/i);
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('aria-describedby', 'foundry-create-hint');
    expect(screen.getByText('0/200')).toBeInTheDocument();

    // At the cap: the counter says so.
    fireEvent.change(input, { target: { value: 'W'.repeat(200) } });
    expect(screen.getByText('200/200')).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(create).not.toBeDisabled();
  });
});
