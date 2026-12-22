/** Fitness coaching records: each record type saves what was typed; client progress; body calculators; CopingPanel and WellnessSection writes. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Any = Record<string, unknown>;
const h = vi.hoisted(() => ({
  items: [] as unknown[], create: vi.fn(async (..._a: unknown[]) => ({})), update: vi.fn(async (..._a: unknown[]) => ({})), remove: vi.fn(async (..._a: unknown[]) => ({})),
  act: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, result: {} })), lensRun: vi.fn(),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: h.items, isLoading: false, isError: false, error: null, refetch: vi.fn(), create: h.create, update: h.update, remove: h.remove }) }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: h.act, isPending: false }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({ data: {} })) }, apiHelpers: {}, lensRun: (...a: unknown[]) => h.lensRun(...a) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null, insights: [] }) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ tabs, onTab, actions, cta, children }: { tabs: { id: string; label: string }[]; onTab: (id: string) => void; actions: React.ReactNode; cta: { label: string; onClick: () => void }; children: React.ReactNode }) => (
    <div><nav>{tabs.map((t) => <button key={t.id} onClick={() => onTab(t.id)}>{t.label}</button>)}</nav>{actions}<button onClick={cta.onClick}>{cta.label}</button>{children}</div>
  ),
}));
vi.mock('@/components/lens/DraftedTextarea', () => ({ DraftedTextarea: ({ onValueChange, placeholder }: { onValueChange: (v: string) => void; placeholder?: string }) => <textarea placeholder={placeholder} onChange={(e) => onValueChange(e.target.value)} /> }));
const none = vi.hoisted(() => () => null);
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: none }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: none }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: none }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: none }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: none }));
vi.mock('@/components/fitness/FitnessStravaSection', () => ({ FitnessStravaSection: () => <p>training log</p> }));

import FitnessApp from '@/components/fitness/FitnessApp';
import { CopingPanel } from '@/components/mind/CopingPanel';
import { WellnessSection } from '@/components/wellness/WellnessSection';

const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
let replies: Record<string, unknown>;
/** lensRun is called both as ({domain, action, input}) and as (domain, action, input). */
const norm = (c: unknown[]) => (typeof c[0] === 'string' ? { action: c[1] as string, input: c[2] as Any } : (c[0] as { action: string; input: Any }));
const sent = (action: string) => h.lensRun.mock.calls.map(norm).filter((c) => c.action === action).map((c) => c.input);
const rec = (id: string, title: string, data: Any) => ({ id, title, data: { status: 'active', description: '', ...data }, meta: {}, createdAt: '2026-12-01T00:00:00Z' });
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const byLabel = (label: string, i = 0) => screen.getAllByLabelText(label)[i];
const under = (label: string | RegExp, i = 0) => screen.getAllByText(label, { selector: 'label' })[i].parentElement!.querySelector('input,select,textarea')!;

beforeEach(() => {
  h.items = []; replies = {}; window.localStorage.clear();
  [h.create, h.update, h.remove, h.lensRun].forEach((f) => f.mockClear());
  h.act.mockReset(); h.act.mockResolvedValue({ ok: true, result: {} });
  h.lensRun.mockImplementation(async (...a: unknown[]) => replies[norm(a).action] ?? ok({}));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('FitnessApp records', () => {
  const newRecord = (tab: string, title: string) => { render(<FitnessApp />); click(tab); click('New record'); type(byLabel('Title'), title); };
  const saved = async () => { click('Create'); await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1)); return (h.create.mock.calls[0][0] as { title: string; data: Any }); };

  it('builds a workout: volume and duration follow the sets', async () => {
    newRecord('Workouts', 'Push day');
    click(/Add Exercise/);
    click('Lower');
    expect(screen.queryByRole('button', { name: /Bench Press/ })).not.toBeInTheDocument();
    click('Upper');
    click(/Bench Press/);
    type(under('Sets'), '5'); type(under('Reps'), '5'); type(under('Weight'), '100');
    expect(screen.getByText('2,500')).toBeInTheDocument(); // 5 × 5 × 100
    expect(screen.getByText('8 min')).toBeInTheDocument(); // 5 × (30 + 60) s = 7.5 min
    type(byLabel('45'), '50');
    const p = await saved();
    expect(p).toMatchObject({ title: 'Push day', data: { artifactType: 'Workout', duration: 50 } });
    expect(p.data.exercises).toEqual([expect.objectContaining({ name: 'Bench Press', category: 'Upper', sets: 5, reps: 5, weight: 100 })]);
  });

  it('plans a program from a block and an existing workout', async () => {
    h.items = [rec('w1', 'Leg day', { artifactType: 'Workout', exercises: [{ sets: 1, reps: 1, weight: 1, restSeconds: 60 }] })];
    newRecord('Programs', 'Base phase');
    click(/Add Block/);
    type(under('Weeks'), '6'); type(under('Overload %'), '3');
    type(byLabel('Existing workout to attach'), 'w1');
    click(/Attach/);
    expect(screen.getByText('Total Duration: 7 weeks')).toBeInTheDocument();
    expect(screen.getByText('Avg Overload: 1.5%')).toBeInTheDocument();
    type(byLabel('e.g. Annual Plan 2026'), 'Year 1');
    const p = await saved();
    expect(p.data).toMatchObject({ macroCycle: 'Year 1', trainingBlocks: [{ weeks: 6, overloadPercent: 3 }, { name: 'Leg day', workoutId: 'w1', weeks: 1 }] });
  });

  it('saves class slots on the chosen day', async () => {
    newRecord('Classes', 'Spin');
    click(/^Tuesday|^Tue/);
    click(/Add Slot/);
    type(under('Enrolled'), '12'); type(under('$/Head'), '20'); type(under('Instructor'), 'Rae');
    const p = await saved();
    expect(p.data.classSlots).toEqual([expect.objectContaining({ day: 'Tuesday', enrolled: 12, pricePerHead: 20, instructor: 'Rae' })]);
  });

  it('saves a roster and season, dropping a removed athlete', async () => {
    newRecord('Teams', 'U18');
    click(/Add Athlete/); click(/Add Athlete/);
    type(byLabel('Name', 0), 'Ari'); type(byLabel('Name', 1), 'Bo'); type(byLabel('Pos', 1), 'GK');
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    click(/Add Game/);
    type(byLabel('Opponent'), 'Rovers'); type(byLabel('Result'), 'W 2-1');
    const p = await saved();
    expect(p.data.roster).toEqual([expect.objectContaining({ name: 'Bo', position: 'GK' })]);
    expect(p.data.seasonSchedule).toEqual([expect.objectContaining({ opponent: 'Rovers', result: 'W 2-1' })]);
  });

  it('moves an athlete along the recruiting pipeline', async () => {
    newRecord('Recruiting', 'Kit');
    click('offered');
    type(byLabel('athlete@email.com'), 'kit@example.test');
    expect((await saved()).data).toMatchObject({ artifactType: 'Athlete', recruitStage: 'offered', email: 'kit@example.test' });
  });

  it('saves client progress over the existing record', async () => {
    h.items = [rec('c1', 'Sam', { artifactType: 'Client', email: 'sam@example.test', complianceRate: 80, goals: [{ label: 'Squat', current: 80, target: 100 }] })];
    render(<FitnessApp />);
    click('Clients');
    fireEvent.click(screen.getByRole('heading', { name: 'Sam' }));
    type(byLabel('Current'), '90');
    click(/Add PR/);
    type(byLabel('Exercise'), 'Deadlift'); type(byLabel('lbs'), '300');
    click(/Save/);
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0]).toEqual(['c1', { data: expect.objectContaining({ email: 'sam@example.test', goals: [{ label: 'Squat', current: 90, target: 100 }], personalRecords: [expect.objectContaining({ exercise: 'Deadlift', weight: 300 })] }) }]);
  });

  it('deletes only on the second press, and shows a refused action', async () => {
    h.items = [rec('w1', 'Leg day', { artifactType: 'Workout' })];
    h.act.mockResolvedValue({ ok: false, error: 'needs three sessions' });
    render(<FitnessApp />);
    click('Workouts');
    click('Delete');
    expect(h.remove).not.toHaveBeenCalled();
    click('Confirm delete?');
    expect(h.remove).toHaveBeenCalledWith('w1');
    click(/Calculate Progression/);
    expect(await screen.findByText(/needs three sessions/)).toBeInTheDocument();
    expect(h.act).toHaveBeenCalledWith({ id: 'w1', action: 'progressionCalc' });
  });

  it('shows each report from the numbers it returned, and keeps a generated plan', async () => {
    h.items = [rec('c1', 'Sam', { artifactType: 'Client' })];
    render(<FitnessApp />);
    click('Clients');
    const run = async (button: RegExp, result: object, text: string | RegExp) => {
      h.act.mockResolvedValueOnce({ ok: true, result });
      click(button);
      expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    };
    await run(/Calculate Progression/, { recommendations: [{ exercise: 'Squat', currentWeight: 100, recommendedWeight: 102.5, currentRPE: 7, recommendation: 'increase_load' }] }, '102.5kg');
    await run(/Body Comp Report/, { bmi: 24.7, bmiCategory: 'Normal', bodyFatPct: null, fatMass: null, leanMass: null }, /Add waist \+ neck/);
    await run(/Attendance Report/, { totalSessions: 10, attended: 8, missed: 2, attendanceRate: 80, currentStreak: 3, longestStreak: 5 }, '8/10 sessions attended');
    await run(/Attendance Report/, { totalSessions: 0, attendanceRate: 0, message: 'No sessions recorded.' }, 'No sessions recorded.');
    await run(/Generate Program/, { plan: { goal: 'strength', weeks: 8, daysPerWeek: 3, progression: 'Add 2.5 kg', nutrition: 'Eat enough', template: [{ day: 'Mon', focus: 'Squat', duration: 60, exercises: [{ name: 'Squat', sets: 5, reps: '5', restSec: 180 }] }] } }, /Add 2.5 kg/);
    click('Save as program');
    expect(await screen.findByText(/Saved as the program/)).toBeInTheDocument();
    expect(h.create.mock.calls[0][0]).toMatchObject({ title: 'strength program — 8wk × 3d', data: { artifactType: 'Program', trainingBlocks: [{ name: 'Mon — Squat', phase: 'Strength', weeks: 8, weeklyVolume: 5, notes: 'Squat 5×5 (rest 180s)' }] } });
  });

  it('gives each training view a header made from its own records', async () => {
    replies['workout-list'] = ok({ workouts: [{ title: 'Push', startedAt: '2026-12-01T10:00:00Z', exercises: [{ sets: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }] }] }] });
    replies['hr-zones'] = ok({ zones: [], maxHr: 187, restingHr: 60 });
    replies['route-list'] = ok({ routes: [{ distanceKm: 5 }, { distanceKm: 7.5 }] });
    replies['recovery-history'] = ok({ days: [{ date: '2026-12-01', recoveryScore: 70, sleepDurationHours: 7.5, hrv: 55, strainYesterday: 10, restingHr: 55, sleepEfficiencyPct: 90 }] });
    replies['activity-summary'] = ok({ days: [] });
    render(<FitnessApp />);
    for (const [tab, text] of [['Log', 'Total sets'], ['HR zones', '187 bpm'], ['Routes', '12.5 km'], ['Recovery', '70%'], ['Finish', '1000 kg'], ['Activity', 'No activity data yet'], ['AI plan', 'None saved']] as const) {
      click(tab);
      await waitFor(() => expect(within(screen.getByTestId('coach-view-header')).getByText(text)).toBeInTheDocument());
    }
  });

  it('reopens a saved record with everything it held, and changes only what was edited', async () => {
    const program = { artifactType: 'Program', status: 'paused', description: 'Base', coach: 'Rae', category: 'Strength', duration: 60, intensity: 'high', schedule: 'Mon', goal: 'Peak', startDate: '2026-12-01', macroCycle: 'Y1', mesoCycle: 'M1', microCycle: 'W1', autoProgressionRules: '+2.5', trainingBlocks: [{ id: 'b1', name: 'Block', phase: 'Power', weeks: 3, weeklyVolume: 10, overloadPercent: 2, notes: 'n' }] };
    h.items = [rec('p1', 'Winter', program), rec('p2', 'Other', { artifactType: 'Program' })];
    render(<FitnessApp />);
    click('Programs');
    type(byLabel('Search...'), 'wint');
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    click('Edit');
    type(byLabel('Coach name'), 'Kai');
    type(byLabel('e.g. Off-season Phase 1'), 'M2');
    type(byLabel('sets/wk'), '14');
    type(byLabel('Block notes...'), 'heavier');
    type(under('Phase'), 'Deload');
    click('Update');
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0]).toMatchObject(['p1', { title: 'Winter', data: { ...program, coach: 'Kai', mesoCycle: 'M2', trainingBlocks: [{ id: 'b1', name: 'Block', phase: 'Deload', weeks: 3, weeklyVolume: 14, overloadPercent: 2, notes: 'heavier' }] } }]);
  });

  it('works out body numbers by the published formulas, and nothing without input', () => {
    render(<FitnessApp />);
    expect(screen.getByText('training log')).toBeInTheDocument();
    click(/Body Comp Tools/);
    type(byLabel('80'), '80'); type(byLabel('180'), '180'); type(byLabel('30'), '30');
    expect(screen.getAllByText(/24\.7/).length).toBeGreaterThan(0); // 80 / 1.8²
    expect(screen.getAllByText(/1,?780/).length).toBeGreaterThan(0); // Mifflin-St Jeor, male
    expect(screen.getAllByText(/2,?759/).length).toBeGreaterThan(0); // × 1.55
    type(byLabel('100'), '100'); type(byLabel('5'), '5');
    expect(screen.getAllByText(/117/).length).toBeGreaterThan(0); // Epley
    expect(screen.getAllByText(/113/).length).toBeGreaterThan(0); // Brzycki
  });
});

describe('CopingPanel', () => {
  it('asks for a trigger, sends the picked ones, and shows a failure', async () => {
    replies.copingStrategies = ok({ strategies: ['Box breathing'], note: 'If you are in danger, call for help.' });
    render(<CopingPanel />);
    click('Show me things to try');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least one.');
    click('anxiety'); click('stress'); click('stress');
    click('Show me things to try');
    expect(await screen.findByText('Box breathing')).toBeInTheDocument();
    expect(sent('copingStrategies')).toEqual([{ triggers: ['anxiety'] }]);
    replies.copingStrategies = { data: { ok: false, error: null, result: null } };
    click('Show me things to try');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not get strategies. Try again.');
    expect(screen.queryByText('Box breathing')).not.toBeInTheDocument();
  });
});

describe('WellnessSection', () => {
  const answers = (...a: (string | null)[]) => { const p = vi.fn(() => (a.length ? a.shift()! : null)); vi.stubGlobal('prompt', p); vi.stubGlobal('confirm', () => true); };
  beforeEach(() => {
    replies['wellness-dashboard-summary'] = ok({ habitCount: 1, habitsDoneToday: 0, workoutsThisWeek: 1, workoutMinThisWeek: 30, avgMoodThisWeek: 4, activeGoals: 1, metricEntryCount: 0 });
    replies['recovery-score'] = ok({ score: 72, band: 'green', advice: 'Go for it', hasEnoughData: true, signals: { sleepHours: 8, hrvMs: null, restingHr: 55 } });
    replies['metrics-trend'] = ok({ type: 'steps', series: [], average: 0, latest: null, trend: 'flat' });
    replies['habits-list'] = ok({ habits: [{ id: 'h1', name: 'Stretch', unit: '', target: 1, color: '#fff', todayValue: 0, doneToday: false, streak: 2, longestStreak: 4, last7: [] }] });
    replies['goals-list'] = ok({ goals: [{ id: 'g1', number: 'G-1', name: 'Run 50 km', target: 50, current: 10, unit: 'km', status: 'active' }] });
    replies['mood-list'] = ok({ moods: [{ id: 'm1', mood: 'good', moodScore: 4, activities: ['walk'], note: 'fine', date: '2026-12-20', at: '' }] });
    replies['workouts-list'] = ok({ workouts: [{ id: 'w1', number: 'W-1', kind: 'run', durationMin: 30, distanceKm: 5, intensity: 'easy', date: '2026-12-20' }] });
  });

  it('keeps habits and goals, with goal checks before anything is sent', async () => {
    answers('Water', 'glasses', '8');
    render(<WellnessSection tabs={['habits', 'goals']} title="Habits and goals" />);
    const row = (await screen.findByText('Stretch')).closest('li')!;
    fireEvent.click(within(row).getAllByRole('button')[0]);
    await waitFor(() => expect(sent('habits-checkin')).toEqual([{ habitId: 'h1', toggle: true }]));
    click(/New habit/);
    await waitFor(() => expect(sent('habits-create')).toEqual([{ name: 'Water', unit: 'glasses', target: 8 }]));
    expect(screen.queryByRole('button', { name: 'Mood' })).not.toBeInTheDocument();
    click('Goals');
    click(/New goal/); click('Create goal');
    expect(screen.getByText('Give the goal a name.')).toBeInTheDocument();
    type(byLabel('Goal name'), 'Sleep');
    click('Create goal');
    expect(screen.getByText('Enter a numeric target value.')).toBeInTheDocument();
    type(byLabel('Target value'), '8');
    replies['goals-create'] = { data: { ok: false, error: 'too many goals', result: null } };
    click('Create goal');
    expect(await screen.findByText('too many goals')).toBeInTheDocument();
    expect(byLabel('Goal name')).toHaveValue('Sleep');
    answers('25');
    click('Update');
    await waitFor(() => expect(sent('goals-update-progress')).toEqual([{ id: 'g1', current: 25 }]));
  });

  it('logs and edits moods and workouts', async () => {
    answers('friends, work', '');
    render(<WellnessSection />);
    await screen.findByRole('button', { name: 'Mood' });
    click('Mood');
    fireEvent.click(await screen.findByText('Great'));
    await waitFor(() => expect(sent('mood-log')).toEqual([{ mood: 'great', activities: ['friends', 'work'], note: '' }]));
    answers('better', 'walk');
    click('Edit mood entry');
    await waitFor(() => expect(sent('mood-update')).toEqual([{ id: 'm1', note: 'better', activities: ['walk'] }]));
    click('Delete mood entry');
    await waitFor(() => expect(sent('mood-delete')).toEqual([{ id: 'm1' }]));
    click('Workouts');
    answers('swim', '40', 'hard');
    click(/Log workout/);
    await waitFor(() => expect(sent('workouts-log')).toEqual([{ kind: 'swim', durationMin: 40, intensity: 'hard' }]));
  });
});
