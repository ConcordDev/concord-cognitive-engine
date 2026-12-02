/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-classroom-003 — panel legs:
 *
 * (1) Materials: a Link material with URL "not a url" was accepted and
 *     announced "Material added". ClassroomWorkspace's add now checks
 *     the URL shape first and flashes the sentence in the panel's own
 *     idiom (the server refuses it too; run() drops server sentences,
 *     so the panel names it). On the pristine panel the add goes
 *     through and "Material added" appears instead.
 *
 * (2) Cohorts page: the create guard used to return in silence on an
 *     empty name and let a whitespace name through to mint a blank
 *     cohort. The guard now routes a blank-after-trim name through
 *     the refusal surface, where it renders in the lens's pinned
 *     idiom ("Failed: missing_name" — the surface form
 *     tests/classroom-lens-states.test.tsx pins for this reason).
 *     Source pin (the page's gates are source-pin by precedent —
 *     cf. forecast); it fails on the pristine page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';

const lensRunMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun: lensRunMock }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null, TimelineView: () => null }));

import { ClassroomWorkspace } from '@/components/classroom/ClassroomWorkspace';

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_d: string, action: string) => {
    if (action === 'material-list') return { data: { ok: true, result: { byTopic: {}, other: [], materials: [] } } };
    if (action === 'material-add') return { data: { ok: true, result: { material: { id: 'mat_x' } } } };
    if (action === 'assignment-list') return { data: { ok: true, result: { assignments: [], other: [] } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('FIX-classroom-003 — the Materials form names a bad Link URL', () => {
  it('flashes the URL sentence and never calls material-add', async () => {
    render(<ClassroomWorkspace cohortId={72} />);
    fireEvent.click(await screen.findByRole('button', { name: /Materials/ }));
    fireEvent.change(document.querySelector('#classroom-material-title')!, { target: { value: 'B6 link probe' } });
    fireEvent.change(document.querySelector('#classroom-material-url')!, { target: { value: 'not a url' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(screen.getByText('Link URL must be a valid http(s) URL.')).toBeTruthy();
    });
    const addCalls = lensRunMock.mock.calls.filter((c) => c[1] === 'material-add');
    expect(addCalls.length).toBe(0);
  });
});

describe('FIX-classroom-003 — the Cohorts page speaks on a blank name', () => {
  const s = fs.readFileSync(path.join(process.cwd(), 'app/lenses/classroom/page.tsx'), 'utf8');

  it('the create guard routes a blank-after-trim name through the refusal surface', () => {
    expect(s).toContain("if (!createForm.name.trim()) { noteRefusal('create', { reason: 'missing_name' }); return; }");
  });
});
