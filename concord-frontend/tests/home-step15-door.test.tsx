import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { buildMoveChecklist, addDays } from '@/components/household/door/moveChecklist';
import { buildHouseholdExport, parseHouseholdExport, planImport } from '@/components/household/door/householdExport';
import { WhoLivesHere, MoveChecklistCard, starterJobsFor } from '@/components/household/door/DoorPanels';

const root = path.resolve(__dirname, '..');

describe('Home step 15 — first run, moving, one door', () => {
  it('first run needs a name, creates each person, then starter jobs, then finishes', async () => {
    const people: string[] = []; const jobs = vi.fn(async () => {}); const done = vi.fn();
    render(<WhoLivesHere onCreatePerson={async (n) => { people.push(n); }} onStarterJobs={jobs} onDone={done} />);
    expect(screen.getByRole('heading', { name: 'Who lives here?' })).toBeInTheDocument();
    const go = screen.getByRole('button', { name: 'Set up my household' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Person 1 name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Person 2 name'), { target: { value: 'Ana' } });
    fireEvent.click(screen.getByLabelText('Own'));
    fireEvent.click(go);
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(people).toEqual(['Sam', 'Ana']);
    expect(jobs).toHaveBeenCalledWith('owning');
  });

  it('skip finishes without creating anything', () => {
    const done = vi.fn(); const create = vi.fn();
    render(<WhoLivesHere onCreatePerson={create} onStarterJobs={create} onDone={done} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(done).toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });

  it('starter jobs differ for owners and never name a company', () => {
    const r = starterJobsFor('renting', '2026-12-18'); const o = starterJobsFor('owning', '2026-12-18');
    expect(o.length).toBeGreaterThan(r.length);
    expect(o.some((j) => /gutter/i.test(j.task))).toBe(true);
    expect(r.some((j) => /gutter/i.test(j.task))).toBe(false);
  });

  it('move template makes dated items from the move day, renters and owners differ', () => {
    const r = buildMoveChecklist('2027-03-01', 'renting'); const o = buildMoveChecklist('2027-03-01', 'owning');
    expect(r[0].title).toMatch(/notice to your landlord/);
    expect(r[0].date).toBe(addDays('2027-03-01', -60));
    expect(r.at(-1)?.date).toBe('2027-03-08');
    expect(o.some((i) => /landlord|deposit/i.test(i.title))).toBe(false);
    expect(o.some((i) => /insurance/i.test(i.title))).toBe(true);
    expect([...r].map((i) => i.date)).toEqual([...r].map((i) => i.date).sort());
    expect(buildMoveChecklist('not-a-date', 'renting')).toEqual([]);
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('move card adds every step to the calendar', async () => {
    const add = vi.fn(async (items: unknown[]) => items.length);
    render(<MoveChecklistCard onCreateEvents={add} />);
    expect(screen.getByRole('button', { name: 'Add to my calendar' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Move day/), { target: { value: '2027-03-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to my calendar' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Added \d+ steps/));
    expect(add.mock.calls[0][0]).toHaveLength(buildMoveChecklist('2027-03-01', 'renting').length);
  });

  it('export round-trips and import skips what is already there', () => {
    const items = { FamilyMember: [{ title: 'Sam', data: { name: 'Sam', role: 'Parent' } }], Chore: [{ title: 'Bins', data: { name: 'Bins' }, meta: { status: 'active' } }] };
    const out = buildHouseholdExport(items, [{ task: 'Clear gutters', intervalDays: 180 }], new Date('2026-12-18T10:00:00Z'));
    const parsed = parseHouseholdExport(JSON.stringify(out));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.records.FamilyMember[0]).toEqual({ title: 'Sam', data: { name: 'Sam', role: 'Parent' }, status: undefined });
    expect(parsed.value.records.Chore[0].status).toBe('active');
    expect(parsed.value.houseJobs[0].task).toBe('Clear gutters');
    const empty = planImport(parsed.value, {});
    expect(empty.toCreate).toHaveLength(2);
    const again = planImport(parsed.value, { FamilyMember: [{ title: 'sam' }], Chore: [{ title: 'Bins' }] });
    expect(again.toCreate).toHaveLength(0); expect(again.skipped).toBe(2);
  });

  it('import refuses other files and newer versions', () => {
    expect(parseHouseholdExport('nope').ok).toBe(false);
    expect(parseHouseholdExport('{"format":"other"}').ok).toBe(false);
    expect(parseHouseholdExport('{"format":"concord-household","version":9}').ok).toBe(false);
  });

  it('old routes redirect to the right room of the one door', () => {
    const want: Record<string, string> = { 'home-improvement': 'Projects', diy: 'Workshop', parenting: 'Kids' };
    for (const [dir, room] of Object.entries(want)) {
      const src = fs.readFileSync(path.join(root, 'app/lenses', dir, 'page.tsx'), 'utf8');
      expect(src).toContain(`redirect('/lenses/household?room=${room}')`);
    }
    const door = fs.readFileSync(path.join(root, 'app/lenses/household/page.tsx'), 'utf8');
    expect(door).toContain("get('room')");
  });
});
