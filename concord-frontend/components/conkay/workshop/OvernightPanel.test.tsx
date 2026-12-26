/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { OvernightPanel, type OvernightRun } from './OvernightPanel';

// TEST fixtures: shapes copied from the server run view; numbers are only
// here to prove the panel renders what the server returned, unchanged.
const prepare = {
  designName: 'TEST wall shelf',
  variables: [
    { id: 'BOARD:geometry.height', nodeName: 'board', label: 'height', value: '19.05 mm' },
    { id: 'BOARD:geometry.width', nodeName: 'board', label: 'width', value: '254 mm' },
  ],
  willNotChange: [
    { id: 'load', kind: 'load', label: 'books load', value: '-24.3 lbf/ft' },
    { id: 'fs', kind: 'safety factor', label: 'safety factor', value: '2' },
    { id: 'mat', kind: 'material', label: 'board material', value: 'Eastern white pine' },
  ],
  goals: [
    { id: 'lighter', available: true },
    { id: 'cheaper', available: false, why: 'this design has no material cost estimate (not priced: Eastern white pine)' },
    { id: 'stronger', available: true },
  ],
  original: { feasible: true, massKg: 2.4, costUsd: null, worstUtilization: 0.4, checks: 2 },
  activeRun: null,
  intensity: 'idle',
};

const baseRun: OvernightRun = {
  id: 'ovn_test1', buildId: 'bld_test', designName: 'TEST wall shelf', goal: 'lighter', cap: 20, seed: 424242,
  status: 'running',
  settings: { variables: [{ id: 'BOARD:geometry.height', nodeName: 'board', label: 'height', min: '3 mm', max: '25 mm' }] },
  original: {
    feasible: true, massKg: 2.4, costUsd: null, worstUtilization: 0.4,
    checks: [
      { check: 'books: M1 von Mises ≤ Fy / 2', plain: 'stress in the material (von Mises)', utilization: 0.4 },
      { check: 'deflection ≤ span/240', plain: 'how much it bends (deflection)', utilization: 0.2 },
    ],
    failing: [],
  },
  tried: 7, passed: 3, failed: 4,
  failureReasons: [{ reason: 'stress in the material (von Mises)', rawReason: 'books: M1 von Mises ≤ Fy / 2', count: 4, closestUtilization: 26156.74 }],
  winners: null, originalBest: false, message: null, createdAt: 1766700000000,
};
const doneRun: OvernightRun = {
  ...baseRun, status: 'done', tried: 20, passed: 9, failed: 11,
  message: '3 versions passed the checks we ran and beat the starting design on lighter. The best is first.',
  failureReasons: [
    { reason: 'stress in the material (von Mises)', rawReason: 'books: M1 von Mises ≤ Fy / 2', count: 8, closestUtilization: 26156.74 },
    { reason: 'how much it bends (deflection)', rawReason: 'deflection ≤ span/240', count: 3, closestUtilization: 1.1 },
  ],
  winners: [{
    versionId: 'ovv_test1', idx: 4,
    edits: [{ id: 'BOARD:geometry.height', value: '0.0082 m' }],
    massKg: 1.03, costUsd: null, worstUtilization: 0.97,
    checks: [{ check: 'books: M1 von Mises ≤ Fy / 2', plain: 'stress in the material (von Mises)', utilization: 0.97 }],
    why: ['1.37 kg lighter than the starting design (2.4 kg → 1.03 kg)', 'passed the 2 checks we ran; the closest used 97 % of its limit'],
    openedBuildId: null, onParetoFront: true,
    uncertainty: { samples: 100, probabilityAnyNotMet: { p: 0, low: 0, high: 0.0295, zeroFailures: true } },
  }],
};
const olderRun: OvernightRun = {
  ...baseRun, id: 'ovn_test0', status: 'cancelled', tried: 5, passed: 1, failed: 4,
  message: 'Cancelled after 5 of 20 versions. Nothing was changed.', createdAt: 1766613600000,
};

let runs: OvernightRun[];
let current: OvernightRun;
let prepareError = '';
let prepareOverride: Record<string, unknown> | null = null;

beforeEach(() => {
  runs = [];
  current = { ...baseRun, tried: 0, passed: 0, failed: 0, failureReasons: [] };
  prepareError = '';
  prepareOverride = null;
  lensRun.mockReset();
  lensRun.mockImplementation(async (_domain: string, action: string, input: Record<string, unknown>) => {
    if (action === 'overnight-prepare') {
      return prepareError
        ? { data: { ok: false, error: 'not_found', message: prepareError } }
        : { data: { ok: true, result: { ...prepare, ...(prepareOverride ?? {}),
            activeRun: (prepareOverride?.activeRun as OvernightRun | undefined)
              ?? runs.find((r) => r.status === 'running' || r.status === 'paused') ?? null } } };
    }
    if (action === 'overnight-list') return { data: { ok: true, result: { runs } } };
    if (action === 'overnight-start') {
      current = { ...current, status: 'running', cap: Number(input.cap) };
      runs = [current, ...runs];
      return { data: { ok: true, result: { run: current } } };
    }
    if (action === 'overnight-pause') current = { ...current, status: 'paused' };
    if (action === 'overnight-resume') current = { ...current, status: 'running' };
    if (action === 'overnight-cancel') current = { ...current, status: 'cancelled', message: 'Cancelled. Nothing was changed.' };
    if (action === 'overnight-get') {
      const found = runs.find((r) => r.id === input.runId) ?? current;
      return { data: { ok: true, result: { run: found.id === current.id ? current : found } } };
    }
    if (action === 'overnight-open-winner') {
      return { data: { ok: true, result: { buildId: 'bld_winner', name: 'TEST wall shelf — overnight winner' } } };
    }
    return { data: { ok: true, result: { run: current } } };
  });
});
afterEach(() => cleanup());

const calls = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action);

describe('OvernightPanel', () => {
  it('a prepare reply with no variables list says it could not load, instead of crashing', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { buildId: 'bld_test' } } }));
    render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Overnight runs could not be loaded.');
  });

  it('start sheet: ranges, will-not-change, cheaper not offered without a cost estimate; start sends one press key', async () => {
    render(<OvernightPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByTestId('overnight-setup'));
    expect(await screen.findByTestId('overnight-start-sheet')).toBeInTheDocument();
    expect(screen.getByLabelText('board height lowest')).toHaveValue('4.76 mm');
    expect(screen.getByLabelText('board height highest')).toHaveValue('76.2 mm');
    expect(screen.getByTestId('overnight-goal-cheaper')).toBeDisabled();
    expect(screen.getByText(/Cheaper is not offered: this design has no material cost estimate/)).toBeInTheDocument();
    expect(screen.getByText(/Will not change \(3\)/)).toBeInTheDocument();
    expect(screen.getByText(/books load/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Versions to try'), { target: { value: '20' } });
    fireEvent.click(screen.getByTestId('overnight-start'));
    expect(await screen.findByTestId('overnight-run')).toHaveTextContent('0 of 20 tried · 0 passed · 0 failed');
    const sent = calls('overnight-start')[0][2] as Record<string, unknown>;
    expect(sent.buildId).toBe('bld_test');
    expect(sent.goal).toBe('lighter');
    expect(sent.cap).toBe(20);
    expect(sent.idempotencyKey).toBeTruthy();
    expect(sent.seed).toBeUndefined();
    expect(sent.variables).toEqual([
      { id: 'BOARD:geometry.height', min: '4.76 mm', max: '76.2 mm' },
      { id: 'BOARD:geometry.width', min: '63.5 mm', max: '1020 mm' },
    ]);
  });

  it('running strip shows real counts and pause/resume/cancel follow server status', async () => {
    runs = [{ ...baseRun }];
    current = { ...baseRun };
    render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-run')).toHaveTextContent('7 of 20 tried · 3 passed · 4 failed');
    fireEvent.click(screen.getByTestId('overnight-pause'));
    expect(await screen.findByTestId('overnight-resume')).toBeInTheDocument();
    expect(screen.getByTestId('overnight-run')).toHaveTextContent('paused');
    fireEvent.click(screen.getByTestId('overnight-resume'));
    expect(await screen.findByTestId('overnight-pause')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('overnight-cancel'));
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('Cancelled. Nothing was changed.');
    expect(calls('overnight-pause')).toHaveLength(1);
    expect(calls('overnight-resume')).toHaveLength(1);
    expect(calls('overnight-cancel')).toHaveLength(1);
  });

  it('morning screen: original beside winner, failure reasons, history, open winner as a new build', async () => {
    runs = [doneRun, olderRun];
    current = doneRun;
    const onOpenBuild = vi.fn();
    render(<OvernightPanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('passed the checks we ran');
    expect(screen.getByTestId('overnight-original')).toHaveTextContent('2.4 kg');
    expect(screen.getByTestId('overnight-original')).toHaveTextContent('passed the 2 we ran');
    const winner = screen.getByTestId('overnight-winner-0');
    expect(winner).toHaveTextContent('1.03 kg');
    expect(winner).toHaveTextContent('board height');
    expect(winner).toHaveTextContent('8.2 mm');
    expect(winner).toHaveTextContent('closest used 97 % of its limit');
    expect(winner).toHaveTextContent('none failed');
    expect(screen.getAllByText('stress in the material (von Mises)', { selector: 'span' }).length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/books: M1 von Mises/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/closest a version came: over 10,000 % of its limit/)).toBeInTheDocument();
    expect(screen.getByTestId('overnight-winner-checks-0')).toHaveTextContent('97 % of its limit');
    expect(screen.getByTestId('overnight-original-checks')).toHaveTextContent('how much it bends (deflection)');
    expect(screen.getByTestId('overnight-run')).toHaveTextContent('seed 424242');
    expect(screen.getByText('8×')).toBeInTheDocument();
    expect(screen.queryByText(/certified|guaranteed safe/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /cancelled · 5\/20 tried/ }));
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('Cancelled after 5 of 20');
    fireEvent.click(screen.getByRole('button', { name: /done · 20\/20 tried/ }));
    expect(await screen.findByTestId('overnight-winner-0')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('overnight-open-0'));
    await waitFor(() => expect(onOpenBuild).toHaveBeenCalledWith('bld_winner'));
    expect(calls('overnight-open-winner')[0][2]).toEqual({ runId: 'ovn_test1', versionId: 'ovv_test1' });
  });

  it('nothing passed and original-best are said plainly, with no winner cards', async () => {
    runs = [{
      ...doneRun, passed: 0, failed: 20, winners: [],
      message: 'Nothing passed the checks we ran in 20 versions. The starting design is unchanged; wider ranges or a different goal may do better.',
    }];
    current = runs[0];
    const { unmount } = render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('Nothing passed');
    expect(screen.queryByTestId('overnight-winner-0')).toBeNull();
    unmount();

    runs = [{ ...doneRun, originalBest: true, message: 'Your starting design is already the best of the 20 versions tried for lighter. It is unchanged.' }];
    current = runs[0];
    render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('already the best');
    expect(screen.getByTestId('overnight-original')).toHaveTextContent('already the best');
  });

  it('a refused prepare is an honest error, not an empty form', async () => {
    prepareError = 'That build is not in your work.';
    render(<OvernightPanel buildId="bld_missing" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('That build is not in your work.');
    expect(screen.queryByTestId('overnight-setup')).toBeNull();
  });

  it('pass2: active run on another design is a banner, not this design\u2019s card; setup blocked with reason', async () => {
    const elsewhere: OvernightRun = {
      ...baseRun, id: 'ovn_else', buildId: 'bld_other', designName: 'TEST other design',
      status: 'running', tried: 12, passed: 5, failed: 7, seed: 777,
    };
    runs = [doneRun, olderRun];
    current = doneRun;
    prepareOverride = { activeRun: elsewhere };
    const onOpenBuild = vi.fn();
    render(<OvernightPanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    const banner = await screen.findByTestId('overnight-active-elsewhere');
    expect(banner).toHaveTextContent('TEST other design');
    expect(banner).toHaveTextContent('12 of 20 tried');
    expect(banner).toHaveTextContent('seed 777');
    // Displayed run is this design's morning, with no pause/cancel for the
    // other design's run rendered here.
    expect(screen.getByTestId('overnight-message')).toHaveTextContent('passed the checks we ran');
    expect(screen.queryByTestId('overnight-pause')).toBeNull();
    expect(screen.queryByTestId('overnight-cancel')).toBeNull();
    expect(screen.getByTestId('overnight-setup')).toBeDisabled();
    expect(screen.getByTestId('overnight-setup-blocked')).toHaveTextContent('one run at a time');
    fireEvent.click(screen.getByTestId('overnight-open-active-design'));
    expect(onOpenBuild).toHaveBeenCalledWith('bld_other');
  });

  it('pass2: history click while a run is active keeps setup blocked and polling tracks the active run', async () => {
    const activeRun: OvernightRun = { ...baseRun, status: 'running', tried: 7 };
    runs = [activeRun, olderRun];
    current = activeRun;
    render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-run')).toHaveTextContent('7 of 20 tried');
    fireEvent.click(screen.getByRole('button', { name: /cancelled · 5\/20 tried/ }));
    expect(await screen.findByTestId('overnight-message')).toHaveTextContent('Cancelled after 5 of 20');
    // Setup does not reappear into a server refusal; the active run is named.
    expect(screen.getByTestId('overnight-active-here')).toHaveTextContent('seed 424242');
    expect(screen.getByTestId('overnight-setup')).toBeDisabled();
    expect(screen.queryByTestId('overnight-start-sheet')).toBeNull();
    // Polling still reads the ACTIVE run, not the displayed history run.
    await waitFor(() => {
      const gets = calls('overnight-get').map((c) => (c[2] as Record<string, unknown>).runId);
      expect(gets).toContain('ovn_test1');
      expect(gets).not.toContain('ovn_test0');
    }, { timeout: 5000 });
    expect(screen.getByTestId('overnight-message')).toHaveTextContent('Cancelled after 5 of 20');
    fireEvent.click(screen.getByTestId('overnight-view-active'));
    expect(await screen.findByTestId('overnight-pause')).toBeInTheDocument();
  });

  it('pass2: more than 8 sizes — defaults cap at 8, count shown, filter, untick frees a slot', async () => {
    prepareOverride = {
      maxVariables: 8,
      variables: Array.from({ length: 14 }, (_, i) => ({
        id: `P${i}:geometry.height`, nodeName: `part ${i + 1}`, label: 'height', value: '10 mm',
      })),
    };
    render(<OvernightPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByTestId('overnight-setup'));
    expect(await screen.findByTestId('overnight-var-count')).toHaveTextContent('8 of 8 sizes chosen');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(14);
    expect(boxes.filter((b) => (b as HTMLInputElement).checked)).toHaveLength(8);
    expect(boxes[8]).toBeDisabled();
    expect(screen.getByText(/At most 8 sizes may change/)).toBeInTheDocument();
    expect(screen.getByLabelText('Filter sizes')).toBeInTheDocument();
    fireEvent.click(boxes[0]);
    expect(await screen.findByTestId('overnight-var-count')).toHaveTextContent('7 of 8 sizes chosen');
    expect(screen.getAllByRole('checkbox')[8]).not.toBeDisabled();
    // Start is never dead from the cap: 7 chosen is startable.
    expect(screen.getByTestId('overnight-start')).not.toBeDisabled();
  });

  it('pass2: seed is optional, sent only when set, and shown with results', async () => {
    render(<OvernightPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByTestId('overnight-setup'));
    fireEvent.change(await screen.findByLabelText('Seed (optional)'), { target: { value: '12345' } });
    fireEvent.click(screen.getByTestId('overnight-start'));
    await screen.findByTestId('overnight-run');
    const sent = calls('overnight-start')[0][2] as Record<string, unknown>;
    expect(sent.seed).toBe(12345);
  });


  it('pass3: nothing-passes morning never says already the best; original-best and failing-original are distinct', async () => {
    const nothing: OvernightRun = {
      ...doneRun, id: 'ovn_nothing', tried: 10, passed: 0, failed: 10, winners: [],
      originalBest: true, // legacy-shaped row: panel must still not contradict itself
      message: 'Nothing passed: 10 versions tried, every one failed a check or was refused.',
    };
    runs = [nothing]; current = nothing;
    const { unmount } = render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-original')).toHaveTextContent('Starting design — no version passed');
    expect(screen.getByTestId('overnight-original')).not.toHaveTextContent('already the best');
    expect(screen.getByTestId('overnight-message')).toHaveTextContent('Nothing passed');
    unmount(); cleanup();

    const best: OvernightRun = {
      ...doneRun, id: 'ovn_best', tried: 10, passed: 10, failed: 0, failureReasons: [],
      originalBest: true,
      message: 'The starting design is already the best of everything tried on this goal.',
    };
    runs = [best]; current = best;
    const second = render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByTestId('overnight-original')).toHaveTextContent('Starting design — already the best');
    second.unmount(); cleanup();

    const failing: OvernightRun = {
      ...doneRun, id: 'ovn_failing', originalBest: false,
      original: {
        feasible: false, massKg: 0.07, costUsd: 1.2, worstUtilization: 9.58,
        checks: [{ check: 'tip: M1 von Mises ≤ Fy / 3', plain: 'stress in the material (von Mises)', utilization: 9.58 }],
        failing: [{ check: 'tip: M1 von Mises ≤ Fy / 3', plain: 'stress in the material (von Mises)', utilization: 9.58 }],
      },
    };
    runs = [failing]; current = failing;
    render(<OvernightPanel buildId="bld_test" />);
    const card = await screen.findByTestId('overnight-original');
    expect(card).toHaveTextContent('Starting design — does not pass yet');
    expect(card).toHaveTextContent('Starting design does not pass: stress in the material (von Mises) at 958 % of its limit');
    expect(card).toHaveTextContent('tip: M1 von Mises ≤ Fy / 3'); // raw retained secondary
  });

  it('pass3: failure reasons over six expand with a count, never silently sliced; uncertainty warnings render', async () => {
    const many: OvernightRun = {
      ...doneRun, id: 'ovn_many', failed: 28,
      failureReasons: Array.from({ length: 8 }, (_, i) => ({
        reason: `plain reason ${i + 1}`, rawReason: `raw check ${i + 1}`, count: 8 - i, closestUtilization: 1.5,
      })),
      winners: [{
        ...doneRun.winners![0],
        uncertainty: {
          samples: 100,
          probabilityAnyNotMet: { p: 0, low: 0, high: 0.0295, zeroFailures: true },
          warnings: ['TEST pine: not varied — no sourced scatter for a design-defined material'],
          method: 'seeded Monte Carlo over sourced coefficients of variation',
        },
      }],
    };
    runs = [many]; current = many;
    render(<OvernightPanel buildId="bld_test" />);
    expect(await screen.findByText(/showing 6 of 8 reasons/)).toBeInTheDocument();
    expect(screen.getByText('plain reason 6')).toBeInTheDocument();
    expect(screen.queryByText('plain reason 7')).toBeNull();
    fireEvent.click(screen.getByTestId('overnight-reasons-toggle'));
    expect(await screen.findByText('plain reason 8')).toBeInTheDocument();
    expect(screen.getByTestId('overnight-reasons-toggle')).toHaveTextContent('Show fewer reasons');
    expect(screen.getByTestId('overnight-uncertainty-warnings-0')).toHaveTextContent('Scatter check note: TEST pine: not varied');
    expect(screen.getByText(/Scatter method: seeded Monte Carlo/)).toBeInTheDocument();
  });

  it('pass3: seed placeholder fits the rail (short words, shrinkable input)', async () => {
    render(<OvernightPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByTestId('overnight-setup'));
    const seed = await screen.findByLabelText('Seed (optional)');
    expect(seed).toHaveAttribute('placeholder', 'fresh seed');
    expect(seed.className).toContain('min-w-0');
  });
});
