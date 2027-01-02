/// <reference types="@testing-library/jest-dom/vitest" />
// Agents The Loom (approved look 2026-12-22 17:30 ET). Rooms once,
// shuttle stopped at approval with one cobalt primary, dropped
// thread reason, bobbin estimated tokens no currency, schedule
// words agree.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { Loom } from '@/components/agents/Loom';

const BOARD = {
  totalAgents: 1, totalRuns: 1, waitingRuns: 1,
  agents: [{ id: 'a1', name: 'Sorter TEST', character: 'careful filer', goal: 'Find notes', tools: ['dtu_read', 'dtu_create'], budgetTokens: 5000, runCount: 1, waitingCount: 1, stateWord: 'Waiting for approval' }],
  schedules: [{ id: 's1', agentId: 'a1', agentName: 'Sorter TEST', kind: 'interval', spec: '3600000', goal: 'Hourly', enabled: false, stateWord: 'Paused', fireCount: 0, lastFiredAt: null }],
  graphs: [], templates: [], taskDefinitions: [],
  tools: [
    { name: 'dtu_read', label: 'Look in your cards', kind: 'read', live: true },
    { name: 'dtu_create', label: 'Save a new card', kind: 'write', live: true },
    { name: 'dtu_update', label: 'Change a card', kind: 'write', live: false },
  ],
  runs: [{
    id: 'r1', agentId: 'a1', agentName: 'Sorter TEST', goal: 'Draft a note', status: 'waiting_approval',
    stoppedReason: null, stepCount: 2, totalTokens: 12,
    steps: [
      { index: 1, tool: 'dtu_read', label: 'Look in your cards', status: 'ok', tokens: 12, latencyMs: 3, outputSummary: '1 of your cards matched',
        output: { cards: [{ id: 'd1', title: 'Crate sizes', summary: 'Pallet is 48 by 40 in' }] } },
      { index: 2, tool: 'dtu_create', label: 'Save a new card', status: 'waiting_approval', tokens: 0, latencyMs: 0, outputSummary: null,
        preview: { action: 'Save this card to your Binder', fields: [{ label: 'Title', value: 'Draft a note' }, { label: 'Text', value: 'Crate sizes: Pallet is 48 by 40 in' }] } },
    ],
  }],
  selected: {
    id: 'a1', name: 'Sorter TEST', character: 'careful filer', goal: 'Find notes', tools: ['dtu_read', 'dtu_create'],
    stateWord: 'Waiting for approval', runCount: 1,
    budget: { capTokens: 5000, usedTokens: 12, remainingTokens: 4988, pctUsed: 0, unit: 'estimated tokens', wording: '12 of 5000 estimated tokens used. No money is charged here.' },
    thread: [],
  },
  note: 'Each agent uses only the tools you allow. Token counts are estimates, with no currency.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) => {
    if (spec?.action === 'loom-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

describe('agents loom', () => {
  it('rooms once, stopped at approval, one approve primary, stop visible', async () => {
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    for (const tab of ['Agents', 'Runs', 'Schedules', 'Teams', 'Characters']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${tab}`) })).toHaveLength(1);
    }
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Stop run/ })).toBeTruthy();
    expect(screen.getByText(/Later steps have not run/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Keller|Run #184|All systems woven|\$\d/i);
    expect(lensRun).toHaveBeenCalledWith({ domain: 'agents', action: 'loom-board', input: {}, inlineError: true });
    fireEvent.click(screen.getByRole('button', { name: /^Runs/ }));
    await screen.findByText(/A run is waiting for your approval above/);
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
  });

  it('token limit in estimated tokens, tools named in plain words, no raw ids', async () => {
    render(<Loom />);
    await screen.findAllByText(/Token limit for Sorter TEST/);
    expect(screen.getAllByText(/12 of 5000 estimated tokens used/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Look in your cards').length).toBeGreaterThan(0);
    expect(screen.queryByText('dtu_read')).toBeNull();
    expect(document.body.textContent).not.toMatch(/warp|bobbin|shuttle/i);
  });

  it('approval shows exactly what the write will save before Approve', async () => {
    render(<Loom />);
    const preview = await screen.findByRole('group', { name: 'What approving will do' });
    expect(preview.textContent).toContain('If you approve: Save this card to your Binder');
    expect(preview.textContent).toContain('Draft a note');
    expect(preview.textContent).toContain('Crate sizes: Pallet is 48 by 40 in');
  });

  it('plans steps from the goal, shows them, and starts the run with those steps', async () => {
    const planned = [{ tool: 'dtu_read', input: 'Find notes about crates', label: 'Look in your cards', waits: false }];
    lensRun.mockImplementation(async (spec: any) => {
      if (spec?.action === 'loom-board') return { data: { ok: true, result: BOARD } };
      if (spec?.action === 'loom-plan') return { data: { ok: true, result: { steps: planned, note: 'Planned 1 step from the goal. Nothing has run; look it over, then start the run.' } } };
      return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
    });
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    fireEvent.click(screen.getByRole('button', { name: /^Runs/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Plan steps from the goal' }));
    const list = await screen.findByRole('list', { name: 'Planned steps' });
    expect(list.textContent).toContain('1. Look in your cards: Find notes about crates');
    expect(lensRun.mock.calls.some((c) => c[0]?.action === 'loom-run-start')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Start run' }));
    await vi.waitFor(() => expect(lensRun.mock.calls.find((c) => c[0]?.action === 'loom-run-start')?.[0].input.steps).toEqual([{ tool: 'dtu_read', input: 'Find notes about crates' }]));
  });

  it('a finished run can be deleted after a second press; Keep cancels', async () => {
    const finished = { ...BOARD.runs[0], id: 'run_done', status: 'completed', goal: 'Old run' };
    const board = { ...BOARD, runs: [...BOARD.runs, finished] };
    lensRun.mockImplementation(async (spec: any) => ({ data: { ok: true, result: spec?.action === 'loom-board' ? board : { note: 'Run deleted from the history.', board } } }));
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    fireEvent.click(screen.getByRole('button', { name: /^Runs/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the run “Old run”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(lensRun.mock.calls.some((c) => c[0]?.action === 'loom-run-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete the run “Old run”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete run' }));
    await vi.waitFor(() => expect(lensRun.mock.calls.find((c) => c[0]?.action === 'loom-run-delete')?.[0].input).toEqual({ runId: 'run_done' }));
  });

  it('a finished step shows what it produced', async () => {
    render(<Loom />);
    fireEvent.click(await screen.findByText('Show what this step produced'));
    expect(screen.getByText('Crate sizes')).toBeTruthy();
  });

  it('schedule paused word agrees, activate offered', async () => {
    render(<Loom />);
    fireEvent.click(await screen.findByRole('button', { name: /^Schedules/ }));
    await screen.findByText('Paused');
    expect(screen.getByRole('button', { name: 'Activate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fire now' })).toBeDisabled();
  });
  it('dirty guard covers form fields; refusal humanised inline, no raw code', async () => {
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Unsaved TEST' } });
    const dirtyEv = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEv);
    expect(dirtyEv.defaultPrevented).toBe(true);
    lensRun.mockImplementation(async (_spec: any) => ({ data: { ok: false, error: 'invalid_input' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }));
    await screen.findByText(/nothing was saved/);
    expect(document.body.textContent).not.toContain('invalid_input');
  });
  it('P3 dirty guard covers reject-reason field', async () => {
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByLabelText('Reject reason'), { target: { value: 'Not yet TEST' } });
    const dirtyEv = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEv);
    expect(dirtyEv.defaultPrevented).toBe(true);
  });
});

describe('loom removal asks first', () => {
  it('no window.confirm; Keep cancels; Remove agent removes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<Loom />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const removes = () => lensRun.mock.calls.filter(([s]: any[]) => s?.action === 'loom-agent-delete').length;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(removes()).toBe(0);
    expect(screen.getByRole('alertdialog', { name: 'Remove Sorter TEST from the loom?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove agent' }));
    await vi.waitFor(() => expect(removes()).toBe(1));
    confirmSpy.mockRestore();
  });
});

describe('agents loom templates', () => {
  it('a template shows only tools that work and imports only those', async () => {
    const board = { ...BOARD, templates: [{ id: 't1', name: 'Editor', type: 'writer', installs: 0, description: 'Tidies cards', tools: ['dtu_read', 'dtu_update'] }] };
    lensRun.mockImplementation(async (spec: any) => {
      if (spec?.action === 'loom-board') return { data: { ok: true, result: board } };
      if (spec?.action === 'importTemplate') return { data: { ok: true, result: { agentDefinition: { name: 'Editor', tools: ['dtu_read', 'dtu_update'], goals: ['Tidy'] } } } };
      return { data: { ok: true, result: { note: 'Done.', board } } };
    });
    render(<Loom />);
    await screen.findByText(/Stopped here for your approval/);
    fireEvent.click(screen.getByRole('button', { name: /^Characters/ }));
    await screen.findByText(/Leaves out Change a card, which isn.t available yet/);
    expect(screen.getByText(/Tidies cards/).closest("div")!.textContent).not.toMatch(/not connected/);
    fireEvent.click(screen.getByRole('button', { name: /Thread this character/ }));
    await vi.waitFor(() => expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ action: 'loom-agent-save', input: expect.objectContaining({ tools: ['dtu_read'] }) })));
  });
});
