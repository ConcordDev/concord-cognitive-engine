/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-game-005, ceiling + stated-limit legs (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The NaN/negative leg was already cured in-tree (unitIssue names the
// stat and holds the check). What remained from the walk: HP 999999 is
// finite and positive, so it computed an Avg Power of 887,511.6 with no
// word, and a 600-char name truncated silently at an unstated cap.
// The panel now holds the check above 100,000 per stat with the reason
// named, and the intro states both limits. On the pristine panel the
// ceiling case produces no note and leaves the button enabled.
//
// Run: ./node_modules/.bin/vitest run tests/game-stat-range-005.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async () => ({ data: { ok: true, result: {}, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, total: 0, create: vi.fn(), update: vi.fn(), remove: vi.fn(), refetch: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => vi.fn(async () => ({})) }));

import { GameDesignLab } from '@/components/game/GameDesignLab';

describe('FIX-game-005 — stat ceiling + stated limits', () => {
  it('999999 HP is named and held; the limits are stated on the surface', () => {
    render(<GameDesignLab />);
    expect(screen.getByText(/stats run 0–100,000; unit names are capped at 200 characters/i)).toBeInTheDocument();

    const check = screen.getByRole('button', { name: /check balance/i });
    expect(check).not.toBeDisabled();

    const hp = screen.getAllByPlaceholderText('hp')[0];
    fireEvent.change(hp, { target: { value: '999999' } });
    expect(screen.getByRole('note')).toHaveTextContent(/hp must be 100,000 or less/i);
    expect(check).toBeDisabled();

    fireEvent.change(hp, { target: { value: '120' } });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(check).not.toBeDisabled();
  });
});
