/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-classroom-006, panel leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The cohort detail disclosed "A named student roster is not
// available in this view yet." The page now loads classroom
// .list_roster for the selected cohort and renders the students'
// public labels. On the pristine page the disclosure stands and no
// roster renders. Mock pattern mirrors classroom-lens-states
// .test.tsx (fetch stubbed with the real nested envelope shape).
//
// Run: ./node_modules/.bin/vitest run tests/classroom-roster-006.test.tsx

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'lens-shell' }, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LensVerticalHero', () => ({ LensVerticalHero: () => null }));
vi.mock('@/components/classroom/ClassroomWorkspace', () => ({ ClassroomWorkspace: () => null }));
vi.mock('@/components/classroom/OpenLibrarySearch', () => ({ OpenLibrarySearch: () => null }));

import ClassroomPage from '@/app/lenses/classroom/page';

function fetchStub() {
  return vi.fn(async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body || '{}') as { name?: string };
    let payload: unknown = { ok: false, reason: 'unknown_macro' };
    if (body.name === 'list_cohorts') {
      payload = {
        ok: true,
        teaching: [{ id: 72, name: 'B6 classroom probe cohort', rubric_dtu_id: null, created_at: 1, enrolled: 2 }],
        studying: [],
      };
    } else if (body.name === 'list_roster') {
      payload = {
        ok: true,
        cohortId: 72,
        count: 2,
        students: [
          { display_name: 'alice-student', enroled_at: 1 },
          { display_name: 'Unnamed student', enroled_at: 2 },
        ],
      };
    }
    return { json: async () => ({ ok: true, result: payload }) };
  });
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub());
  sessionStorage.clear();
});

describe('FIX-classroom-006 — the cohort detail renders the named roster', () => {
  it('selecting a cohort shows its students by name', async () => {
    render(<ClassroomPage />);
    const rows = await screen.findAllByRole('button', { name: /B6 classroom probe cohort/ });
    fireEvent.click(rows[0]);
    expect(await screen.findByText('alice-student')).toBeInTheDocument();
    expect(screen.getByText('Unnamed student')).toBeInTheDocument();
    expect(screen.queryByText(/named student roster is not available/i)).not.toBeInTheDocument();
  });
});
