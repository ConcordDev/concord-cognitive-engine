/// <reference types="@testing-library/jest-dom/vitest" />
// Education — The Register (approved look 2026-12-22 08:27 ET v2).
// Flow counts reconcile to roster, no Drafting chip, stamp only on
// returned rows, gradebook basis returned-only, learner sees margin
// feedback. Mock shape is the register-board result exactly.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: any) => lensRun(spec.domain, spec.action, spec.input), api: { get: vi.fn(), post: vi.fn() } }));

import { Register } from '@/components/education/reading/Register';

const GRADE = { score: 17, maxPoints: 20, pct: 85, letter: 'B', feedback: 'Strong thesis — evidence needs page refs', rubricScores: [{ criterion: 'Claim', score: 7, max: 8 }], returnedAt: '2026-12-24T10:00:00.000Z' };
const BOARD = {
  today: '2026-12-24',
  aggregate: { teachingCourses: 1, learners: 2, assignments: 1, awaitingMarking: 0, returned: 1, needsAttention: 1 },
  note: 'Register states come from hand-in records: returned, handed in awaiting marking, or not started. There is no drafting state — Concord holds no draft record. Attendance is teacher-recorded, not live presence.',
  teaching: [{
    courseId: 'c1', title: 'Register English TEST', status: 'published', rosterCount: 2,
    assignments: [{
      id: 'a1', title: 'Set text essay', description: '', dueAt: '2026-12-20', maxPoints: 20,
      peerReviewCount: 1, rubric: [{ criterion: 'Claim', max: 8 }], createdAt: '2026-12-18T09:00:00.000Z',
      flow: { set: 2, handedIn: 1, marking: 0, returned: 1, notStarted: 1 },
    }],
    roster: [
      { rowKey: 'enr1', enrollmentId: 'enr1', enrolledAt: '2026-12-18T09:00:00.000Z', leftCourse: false,
        learner: { displayName: 'ana-test', isMine: false }, attendanceToday: 'present', handIns: 1, returnedCount: 1,
        cells: { a1: { state: 'returned', submissionId: 's1', submissions: 1, submittedAt: '2026-12-19T09:00:00.000Z', text: 'Ana essay TEST', peerReviews: 0, grade: GRADE } } },
      { rowKey: 'enr2', enrollmentId: 'enr2', enrolledAt: '2026-12-18T09:00:00.000Z', leftCourse: false,
        learner: { displayName: 'ben-test', isMine: false }, attendanceToday: 'late', handIns: 0, returnedCount: 0,
        cells: { a1: { state: 'not_started', submissionId: null, submissions: 0, submittedAt: null, text: null, peerReviews: 0, grade: null } } },
    ],
    gradebook: {
      distribution: [{ band: '90–100', count: 0 }, { band: '80–89', count: 1 }, { band: '70–79', count: 0 }, { band: '60–69', count: 0 }, { band: 'below 60', count: 0 }],
      medianPct: 85, returnedCount: 1,
      basis: 'Returned work only (1 returned). Handed-in and not-started work is not in the distribution or median.',
    },
    needsAttention: [{ kind: 'not_started_past_due', assignmentId: 'a1', rowKey: 'enr2', reason: 'ben-test — not started on “Set text essay”, past due (due 2026-12-20).' }],
    needsAttentionTotal: 1,
    attendance: { date: '2026-12-24', present: 1, late: 1, absent: 0, unmarked: 0, markedAt: '2026-12-24T09:00:00.000Z' },
    day: { dueToday: 0, pastDue: 1, returnsToday: 1, awaitingMarking: 0 },
  }],
  learning: [{
    courseId: 'c2', courseTitle: 'Other Course TEST',
    assignments: [{
      id: 'a9', title: 'Reading response', description: '', dueAt: '2026-12-27', maxPoints: 10,
      peerReviewCount: 0, rubric: [], myState: 'returned',
      mySubmission: { id: 's9', text: 'My response', submittedAt: '2026-12-22T09:00:00.000Z', peerReviews: [], grade: { ...GRADE, score: 8, maxPoints: 10, pct: 80 } },
    }],
  }],
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'register-board') return { data: { ok: true, result: BOARD } };
    if (action === 'cohorts-list') return { data: { ok: true, result: { cohorts: [] } } };
    return { data: { ok: true, result: { note: 'Recorded.' } } };
  });
});

describe('education register', () => {
  it('tabs once, flow reconciles, stamp on returned row only, no drafting chip', async () => {
    render(<Register onToast={() => {}} />);
    await screen.findByText('ana-test');
    for (const tab of ['Class', 'Assignments', 'Gradebook', 'Roster']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/Showing 2 of 2 · returned 1 \+ marking 0 \+ not started 1 = 2/)).toBeTruthy();
    expect(screen.getByText(/Returned · 17\/20 · 2026-12-24/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Drafting/ })).toBeNull();
    expect(screen.getByText(/No “drafting” state/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Amara|Ben Cho|Hartley|May 2026|B\+ · TODAY/);
  });

  it('gradebook heatmap one cell each, distribution basis, needs attention plain reason', async () => {
    render(<Register onToast={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gradebook' }));
    await screen.findByText(/Gradebook heatmap/);
    expect(screen.getByText('B 85%')).toBeTruthy();
    expect(screen.getByText(/Returned work only \(1 returned\)/)).toBeTruthy();
    expect(screen.getByText(/Median 85%/)).toBeTruthy();
    expect(screen.getByText(/ben-test — not started/)).toBeTruthy();
    expect(screen.getByText(/no nudge is sent/)).toBeTruthy();
  });

  it('learner hand-ins show returned grade + margin feedback', async () => {
    render(<Register onToast={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Assignments' }));
    await screen.findByText('Your hand-ins');
    expect(screen.getByText(/Returned · 8\/10/)).toBeTruthy();
    expect(screen.getByText(/Margin feedback:/)).toBeTruthy();
    expect(screen.getAllByText(/Strong thesis/).length).toBeGreaterThan(0);
  });
});

import { registerWords } from '@/components/education/reading/rr';
describe('education figma-refine frontend guards', () => {
  it('adds the assignment due date to Calendar as an all-day event and says so only after the server answers', async () => {
    const onToast = vi.fn();
    render(<Register onToast={onToast} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add due date to Calendar' }));
    await vi.waitFor(() => expect(lensRun).toHaveBeenCalledWith('calendar', 'events-create',
      { title: 'Due: Set text essay (Register English TEST)', start: '2026-12-20T00:00:00', allDay: true }));
    await vi.waitFor(() => expect(onToast).toHaveBeenCalledWith('“Set text essay” is in your Calendar on 2026-12-20.'));
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'register-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'valid start (ISO) required' } };
    });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Add due date to Calendar' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Add due date to Calendar' }));
    await vi.waitFor(() => expect(onToast).toHaveBeenLastCalledWith('valid start (ISO) required'));
  });

  it('humaniser never surfaces raw STATE codes', () => {
    expect(registerWords('STATE unavailable')).not.toMatch(/STATE/);
  });
});
