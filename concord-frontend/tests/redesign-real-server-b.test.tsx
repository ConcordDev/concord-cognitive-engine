/// <reference types="@testing-library/jest-dom/vitest" />
// Redesigned screens driven against their real server code. See helpers/real-server.
import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { did, didAll, everyRoom, loadServer, run, show } from './helpers/real-server';
import { MeetingHall } from '@/components/council/MeetingHall';
import FiveYearDiary from '@/components/daily/FiveYearDiary';
import CardIndex from '@/components/database/CardIndex';
import BattalionBoard from '@/components/defense/BattalionBoard';
import { DiyWorkbench } from '@/components/diy/DiyWorkbench';
import Herbarium from '@/components/docs/Herbarium';
import { Register } from '@/components/education/reading/Register';
await loadServer('council', 'productivity', 'daily', 'database', 'defense', 'diy', 'docs', 'education', 'reading-room', 'calendar');
const Defense = () => { const [r, set] = useState<React.ComponentProps<typeof BattalionBoard>['room']>('board' as never); return <BattalionBoard room={r} onRoomChange={set} />; };

/** A course with one student, one piece of work set and one handed in. */
async function classWithWork() {
  const course = await run({ domain: 'education', action: 'courses-create', input: { title: 'Bread', description: 'Flour and time' } });
  const courseId = (course.data.result as { course: { id: string } }).course.id;
  await run({ domain: 'education', action: 'enrollments-enroll', input: { courseId } }, 'student-1');
  const set = await run({ domain: 'education', action: 'assignments-create', input: { courseId, title: 'First loaf', description: 'Bake one', maxPoints: 10 } });
  const assignmentId = (set.data.result as { assignment: { id: string } }).assignment.id;
  await run({ domain: 'education', action: 'assignments-submit', input: { assignmentId, text: 'It rose.' } }, 'student-1');
}

describe('redesigned screens against their real server code', () => {
  it('Council', async () => {
    await everyRoom(<MeetingHall />, 'Meeting Hall rooms');
    didAll('proposal-create', 'meeting-create', 'attendee-check-in', 'action-create', 'member-leave');
  }, 60_000);
  it('Daily', async () => {
    await everyRoom(<FiveYearDiary />, 'Daily rooms');
    didAll('entry-create', 'entry-update', 'entry-delete', 'journal-create', 'lock-set');
  }, 60_000);
  it('Database', async () => {
    await everyRoom(<CardIndex />, 'Database rooms');
    didAll('connection-create', 'query-run', 'schema-create', 'migrationPlan', 'dataset-create');
  }, 60_000);
  it('Defense', async () => {
    await everyRoom(<Defense />, 'Defense rooms');
    didAll('unit-upsert', 'order-ack', 'threat-escalate', 'supply-advance', 'threatAssessment', 'incidentResponse');
  }, 60_000);
  it('DIY', async () => {
    await everyRoom(<DiyWorkbench />, 'DIY rooms');
    didAll('project-create', 'cutList', 'project-tool-gate', 'project-publish', 'project-delete');
  }, 60_000);
  it('Docs', async () => {
    await everyRoom(<Herbarium />, 'Docs rooms');
    didAll('herb-page-save', 'herb-version-restore', 'herb-db-row-add', 'herb-share-revoke');
  }, 60_000);
  it('Education, teaching a class', async () => {
    await classWithWork();
    const { container, unmount } = show(<Register onToast={() => {}} />);
    await waitFor(() => expect(container.querySelector('tbody button')).toBeTruthy());
    await act(async () => { fireEvent.click(container.querySelector('tbody button')!); });
    fireEvent.change(screen.getByLabelText('Score'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText(/margin feedback/i), { target: { value: 'Good crust.' } });
    await act(async () => { fireEvent.submit(screen.getByLabelText('Score').closest('form')!); });
    await waitFor(() => expect(container.querySelector('tbody')).toHaveTextContent('Returned · 8/10'));
    unmount();
    await everyRoom(<Register onToast={() => {}} />, 'Register rooms', [[/due|date|when/i, '2027-06-10'], [/points|score|mark/i, '8']]);
    expect(did()).toEqual(expect.arrayContaining(['register-attendance', 'register-return', 'assignments-create', 'cohorts-create']));
  }, 60_000);
  it('Education, taking a class', async () => {
    const { data } = await run({ domain: 'education', action: 'courses-create', input: { title: 'Bread', description: 'Flour and time' } }, 'teacher-1');
    const courseId = (data.result as { course: { id: string } }).course.id;
    await run({ domain: 'education', action: 'enrollments-enroll', input: { courseId } });
    await run({ domain: 'education', action: 'assignments-create', input: { courseId, title: 'First loaf', description: 'Bake one', maxPoints: 10 } }, 'teacher-1');
    await everyRoom(<Register onToast={() => {}} />, 'Register rooms');
    expect(did()).toContain('assignments-submit');
  }, 60_000);
});
