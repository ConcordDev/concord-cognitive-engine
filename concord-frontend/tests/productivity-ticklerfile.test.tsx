import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import TicklerFile from '@/components/productivity/TicklerFile';

const today = (() => {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();
const slip = {
  id: 'tsk1', content: 'TEST water plants', dueDate: today, dueTime: '15:00', priority: 3,
  labels: ['home'], projectId: null, projectName: null, recurring: 'weekly',
  nextDue: '2027-01-06', dueState: 'today', subtasks: [], notes: '', done: false,
};
const doneSlip = { ...slip, id: 'tsk-done', content: 'TEST done slip', done: true, recurring: null, nextDue: null, dueState: 'done' };
const board = {
  today: { date: today, slips: [slip], doneSlips: [doneSlip], dueToday: 1, carriedOver: 0, openSlips: 1, doneToday: 1, basis: 'open slips = due today + carried over' },
  dayTabs: Array.from({ length: 31 }, (_, i) => ({ day: i + 1, date: null, isToday: i + 1 === Number(today.slice(8)), count: 0 })),
  monthTabs: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, year: 2026, isCurrent: i + 1 === Number(today.slice(5, 7)), count: 0 })),
  upcoming: [], noDate: [], projects: [],
  counts: { open: 1, done: 0, noDate: 0, upcoming: 0, basis: 'open = carried + due today + upcoming + no date' },
};

function mockAll() {
  lensRun.mockImplementation(async (spec: any) => { const name = spec?.action;
    if (name === 'tickler-board') return { data: { ok: true, result: board } };
    if (name === 'tickler-habits') return { data: { ok: true, result: { habits: [{
      id: 'h1', name: 'Morning page', cadence: 'daily', totalCheckins: 2, doneToday: false,
      last14: Array.from({ length: 14 }, (_, i) => ({ date: `2026-12-${String(i + 10)}`, done: i === 12, isToday: i === 13 })),
      note: 'Dots are recorded check-ins. Missed a day? Nothing is broken.',
    }], count: 1 } } };
    if (name === 'goal-list') return { data: { ok: true, result: { goals: [{
      id: 'g1', title: 'Finish plan', milestones: [{ id: 'm1', title: 'Draft', done: true }],
      linkedTasks: [], progress: { done: 1, total: 2, percent: 50, basis: '1 of 2 milestones recorded done + 0 of 0 linked slips done' },
    }], count: 1 } } };
    if (name === 'tickler-focus-stats') return { data: { ok: true, result: { todaySeconds: 754, todaySessions: 1, totalSeconds: 754, totalSessions: 1, recent: [], basis: 'recorded focus sessions only' } } };
    if (name === 'tickler-parse') return { data: { ok: true, result: { created: false, parsed: {
      content: 'Email Sam', dueDate: today, dueTime: '09:00', priority: 2, projectName: 'work',
      labels: ['urgent'], recurring: 'weekly', invalidDate: null, assigneeId: null,
      note: 'Preview only — nothing is filed until you confirm.',
    } } } };
    if (name === 'reminders-missed') return { data: { ok: true, result: { missed: [{ id: 'rem1', task: 'TEST missed slip', remindAt: `${today}T09:00`, timeZone: 'America/New_York' }], count: 1 } } };
    if (name === 'reminders-seen') return { data: { ok: true, result: { marked: 1 } } };
    if (name === 'tickler-add') return { data: { ok: true, result: { task: { ...slip, id: 'tsk2', content: 'Email Sam' } } } };
    if (name === 'task-complete') return { data: { ok: true, result: { task: doneSlip, spawned: null, spawnedKept: null } } };
    return { data: { ok: true, result: {} } };
  });
}

describe('TicklerFile', () => {
  beforeEach(() => { lensRun.mockReset(); mockAll(); });

  it('renders rooms once, today folder counts, recurring stamp, no streak/karma', async () => {
    render(<TicklerFile />);
    expect(await screen.findByText('TEST water plants')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Productivity rooms' });
    expect(nav.querySelectorAll('button')).toHaveLength(7);
    expect(screen.getByText(/1 open slips · 1 due today · 0 carried over · 1 done today/)).toBeInTheDocument();
    expect(screen.getAllByText(/Next:/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Missed a day? Nothing is broken.').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/karma: [0-9]|[0-9]+-day streak|current streak/i);
  });

  it('deleting a slip or a habit asks in place; only the second press deletes', async () => {
    render(<TicklerFile />);
    await screen.findByText('TEST water plants');
    const called = (a: string) => lensRun.mock.calls.some((c: any[]) => c[0]?.action === a);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slip' }));
    expect(screen.getByText('Delete this slip for good?')).toBeInTheDocument();
    expect(called('task-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByText('Delete this slip for good?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete slip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(called('task-delete')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: 'Habits' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete habit Morning page' }));
    expect(called('habit-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(called('habit-delete')).toBe(true));
  });

  it('Import JSON is a label around a focusable input, so the whole button opens the picker', async () => {
    render(<TicklerFile />);
    await screen.findByText('TEST water plants');
    const input = screen.getByLabelText('Import tickler JSON') as HTMLInputElement;
    const label = input.closest('label')!;
    expect(label).toBeTruthy();
    expect(input.className.split(/\s+/)).toContain('sr-only');
    const opened = vi.fn();
    input.addEventListener('click', opened);
    fireEvent.click(label);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('slips handed over from Daily or Docs link back to where they came from', async () => {
    const base = lensRun.getMockImplementation()!;
    lensRun.mockImplementation(async (spec: any) => spec?.action === 'tickler-board'
      ? { data: { ok: true, result: { ...board, today: { ...board.today, slips: [{ ...slip, id: 'tsk-d', content: 'TEST call the dentist', labels: ['from-diary'], recurring: null, nextDue: null }, { ...slip, id: 'tsk-e', content: 'TEST log moisture', labels: ['from-docs'], recurring: null, nextDue: null }] } } } }
      : base(spec));
    render(<TicklerFile />);
    await screen.findByText('TEST call the dentist');
    expect(screen.getByRole('link', { name: 'From your diary' }).getAttribute('href')).toBe('/lenses/daily');
    expect(screen.queryByText('@from-diary')).toBeNull();
    expect(screen.getByRole('link', { name: 'From Docs' }).getAttribute('href')).toBe('/lenses/docs');
    expect(screen.queryByText('@from-docs')).toBeNull();
  });

  it('slips from Voice, Mine and Council link back too, by their own labels', async () => {
    const base = lensRun.getMockImplementation()!;
    const handed = [['from-voice', 'TEST send the minutes'], ['from-mine', 'TEST renew the permit'], ['from-council', 'TEST get roof quotes']]
      .map(([label, content], i) => ({ ...slip, id: `tsk-o${i}`, content, labels: [label], recurring: null, nextDue: null }));
    lensRun.mockImplementation(async (spec: any) => spec?.action === 'tickler-board'
      ? { data: { ok: true, result: { ...board, today: { ...board.today, slips: handed } } } }
      : base(spec));
    render(<TicklerFile />);
    await screen.findByText('TEST send the minutes');
    expect(screen.getByRole('link', { name: 'From a voice note' }).getAttribute('href')).toBe('/lenses/voice');
    expect(screen.getByRole('link', { name: 'From Mine permits' }).getAttribute('href')).toBe('/lenses/mining');
    expect(screen.getByRole('link', { name: 'From a council meeting' }).getAttribute('href')).toBe('/lenses/council');
    expect(screen.queryByText(/@from-/)).toBeNull();
  });

  it('quick-add previews before filing; confirm is the save', async () => {
    render(<TicklerFile />);
    await screen.findByText('TEST water plants');
    fireEvent.change(screen.getByLabelText('Quick add'), { target: { value: 'Email Sam tomorrow at 9 #work @urgent p2 every week' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview filing' }));
    expect(await screen.findByText(/Preview — nothing saved yet/)).toBeInTheDocument();
    expect(screen.getByText(/labels, not a person/)).toBeInTheDocument();
    expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'tickler-add')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and file' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'tickler-add')).toBe(true));
    const addCall = lensRun.mock.calls.find((c: any[]) => c[0]?.action === 'tickler-add');
    expect(addCall[0].input.createProject).toBe(false);
  });

  it('discarding a preview clears the text and says nothing was saved', async () => {
    render(<TicklerFile />);
    await screen.findByText('TEST water plants');
    fireEvent.change(screen.getByLabelText('Quick add'), { target: { value: 'Email Sam tomorrow at 9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview filing' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard preview' }));
    expect(screen.getByLabelText('Quick add')).toHaveValue('');
    expect(await screen.findByText('Preview discarded. Nothing was saved.')).toBeInTheDocument();
    expect(screen.queryByText(/Preview only — check the filing/)).toBeNull();
  });

  it('every call is inlineError spec; missed reminder banner with Got it (main preservation)', async () => {
    render(<TicklerFile />);
    expect(await screen.findByText(/Came due while you were away/)).toBeInTheDocument();
    expect(screen.getByText(/TEST missed slip/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'reminders-seen')).toBe(true));
    expect(lensRun.mock.calls.every((c: any[]) => c[0] && typeof c[0] === 'object' && c[0].inlineError === true)).toBe(true);
  });

  it('habits room shows dots without streak; goals show recorded basis', async () => {
    render(<TicklerFile />);
    await screen.findByText('TEST water plants');
    fireEvent.click(screen.getByRole('button', { name: 'Habits' }));
    expect(await screen.findByText(/No streak is kept or shown/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record today' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Goals' }));
    expect((await screen.findAllByText(/1 of 2 milestones recorded done/)).length).toBeGreaterThan(0);
    expect(await screen.findByText(/never a typed percentage/)).toBeInTheDocument();
  });
});

describe('TicklerFile AUDIT-1 pass 2', () => {
  beforeEach(() => { lensRun.mockReset(); mockAll(); });

  it('open checkbox is an empty white box; done slip listed today and reopenable (P3-1/P3-3)', async () => {
    render(<TicklerFile />);
    const openBox = await screen.findByLabelText('Complete TEST water plants');
    expect(openBox.className).toMatch(/appearance-none/);
    // The empty box is filled with the card colour (white by day) from the palette tokens.
    expect(openBox.className).toMatch(/bg-\[color:var\(--tk-card\)\]/);
    expect(openBox).not.toBeChecked();
    expect(await screen.findByText(/Done today/)).toBeInTheDocument();
    expect(screen.getByText('TEST done slip')).toBeInTheDocument();
    const doneBox = screen.getByLabelText('Reopen TEST done slip');
    expect(doneBox).toBeChecked();
    expect(doneBox.className).toMatch(/checked:bg-\[color:var\(--tk-accent\)\]/);
    fireEvent.click(doneBox);
    await waitFor(() => expect(lensRun.mock.calls.some((c: any[]) =>
      c[0]?.action === 'task-complete' && c[0]?.input?.reopen === true && c[0]?.input?.id === 'tsk-done')).toBe(true));
  });
});
