/// <reference types="@testing-library/jest-dom/vitest" />
// Game Design Prototype Box (approved look 2026-12-22 17:31 ET).
// Rooms once, score track markers only from recorded runs, empty slot
// not recorded, counts reconcile, no invented project/saved claim.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { PrototypeBox } from '@/components/game-design/PrototypeBox';

const BOARD = {
  totalGames: 1, totalLevels: 1, totalRuns: 3,
  games: [{ id: 'g1', title: 'Crate Relay TEST', genre: 'platformer', levelCount: 1, mechanicCount: 1, entityCount: 1, playtestRuns: 3 }],
  selected: {
    id: 'g1', title: 'Crate Relay TEST', genre: 'platformer', platform: 'pc', pitch: 'Push crates.',
    levelCount: 1, mechanicCount: 1, entityCount: 1, narrativeCount: 2, playtestRuns: 3,
    gdd: [{ id: 's1', title: 'Core loop', content: 'Push, jump, collect.' }],
    mechanics: [{ id: 'm1', name: 'Crate push', category: 'core' }],
    entities: [{ id: 'e1', name: 'Crate crab', kind: 'enemy', health: 30, damage: 5, speed: 2 }],
    loops: [{ id: 'l1', name: 'Collect loop', kind: 'core', netDelta: 0, steps: [{ id: 'st1', label: 'Collect coin', delta: 1, resource: 'coins' }] }],
    narrative: { nodes: [{ id: 'n1', title: 'Dock arrival', kind: 'start', body: 'You arrive.' }], links: [] },
    levels: [{ id: 'lv1', name: 'Dock 1', cols: 4, rows: 2, layerCount: 2 }],
    level: { id: 'lv1', name: 'Dock 1', cols: 4, rows: 2, layers: [
      { id: 'bg', name: 'Background', kind: 'tile', tiles: [null, null, null, null, null, null, null, null] },
      { id: 'fg', name: 'Foreground', kind: 'tile', tiles: ['spawn', 'chest', 'spike', 'exit', null, null, null, null] },
    ] },
    tiles: [
      { id: 'spawn', name: 'Spawn', color: '#22c55e', category: 'marker' },
      { id: 'chest', name: 'Chest', color: '#eab308', category: 'marker' },
      { id: 'spike', name: 'Spikes', color: '#ef4444', category: 'hazard' },
      { id: 'exit', name: 'Exit', color: '#a855f7', category: 'marker' },
      { id: 'wall', name: 'Wall', color: '#44403c', category: 'structure' },
    ],
    economy: { tileCounts: { chest: 1, spike: 1 }, chestsPlaced: 1, hazardsPlaced: 1, spawnsPlaced: 1, exitsPlaced: 1, basis: 'Counted from tiles placed.' },
    playtest: { runs: 3, completed: 1, died: 1, quit: 1, timeout: 0, completionRate: 33, deathsTally: 3, collectedTotal: 3, avgDurationMs: 33333, recent: [] },
  },
  scoreTrack: [
    { n: 1, marker: 'finish', outcome: 'completed', deaths: 1, collected: 2 },
    { n: 2, marker: 'death', outcome: 'died', deaths: 2, collected: 1 },
    { n: 3, marker: 'quit', outcome: 'quit', deaths: 0, collected: 0 },
  ],
  note: 'Prototype numbers: a score-track marker drops only when a playtest run is recorded.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (arg: any) => { const action = arg.action;
    if (action === 'box-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Done.' } } };
  });
});

describe('prototype box', () => {
  it('rooms once, track markers finish/death/quit distinct, empty not recorded', async () => {
    render(<PrototypeBox />);
    await screen.findByText(/Score track/);
    for (const tab of ['Design', 'Level', 'Economy', 'Story', 'Playtest', 'Export']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByLabelText('Run 1 finish')).toBeTruthy();
    expect(screen.getByLabelText('Run 2 death')).toBeTruthy();
    expect(screen.getByLabelText('Run 3 quit')).toBeTruthy();
    expect(screen.getByLabelText('Slot 4 not recorded')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Tidal Relay|Ashen Hollow|Saved locally|v0\.9\.4/i);
    expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ domain: 'game-design', action: 'box-board', inlineError: true }));
  });

  it('level greybox counts reconcile with placed tiles, sole lilac playtest action', async () => {
    render(<PrototypeBox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Level' }));
    await screen.findByText(/1 chests placed · 1 hazards · 1 spawn · 1 exit/);
    expect(screen.getByRole('button', { name: 'Playtest this level' })).toBeTruthy();
    expect(screen.getByLabelText(/Cell 2,1 chest/)).toBeTruthy();
  });

  it('playtest scoresheet reconciles outcomes and deaths tally', async () => {
    render(<PrototypeBox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Playtest' }));
    await screen.findByText(/3 runs · 1 finished · 1 died · 1 quit · 0 timeout/);
    expect(screen.getByText(/Deaths tally 3/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record playtest run' })).toBeTruthy();
  });
});

describe('prototype box standing family (lens16)', () => {
  it('inlineError call shape; raw code refusal humanised, form kept', async () => {
    lensRun.mockImplementation(async (arg: any) => {
      const action = typeof arg === 'object' ? arg.action : arg;
      if (action === 'box-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'invalid_input' } };
    });
    render(<PrototypeBox />);
    const title = await screen.findByLabelText('Game title');
    fireEvent.change(title, { target: { value: 'Keep Me TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create prototype' }));
    await screen.findByText(/nothing was saved/i);
    expect(document.body.textContent).not.toMatch(/invalid_input/);
    expect((screen.getByLabelText('Game title') as HTMLInputElement).value).toBe('Keep Me TEST');
    expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ domain: 'game-design', action: 'box-board', inlineError: true }));
  });
});

describe('AUDIT-16 pass2 frontend', () => {
  it('dirty guard covers non-title fields (genre-only edit warns on unload)', async () => {
    render(<PrototypeBox />);
    const genre = await screen.findByLabelText('Game genre');
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(genre, { target: { value: 'roguelike' } });
    const dirtyEv = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEv);
    expect(dirtyEv.defaultPrevented).toBe(true);
  });
});

describe('prototype box deletes ask first', () => {
  it('deleting a game asks on the page, not in window.confirm; Keep cancels', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<PrototypeBox />);
    await screen.findAllByText('Crate Relay TEST');
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    const deletes = () => lensRun.mock.calls.filter(([s]: any[]) => s?.action === 'game-delete').length;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(deletes()).toBe(0);
    expect(screen.getByRole('alertdialog', { name: 'Delete “Crate Relay TEST” with its levels and records?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    const ask = screen.getByRole('alertdialog');
    fireEvent.click(Array.from(ask.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete')!);
    await vi.waitFor(() => expect(deletes()).toBe(1));
    confirmSpy.mockRestore();
  });
});
