/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
let flagOn = true;
vi.mock('@/hooks/useClientConfig', () => ({
  useClientConfig: () => ({ flags: { worldDensity: false, worldRealPhysics: flagOn } }),
}));
import { WorldPhysicsPanel, type WorldPhysicsResult } from './WorldPhysicsPanel';

// TEST fixtures: shapes copied from the server world-physics result.
const gameLoad = { label: 'GAME-LOAD — deterministic district load model in game units; NOT an engineering verdict',
  note: 'Separate game-load model.', status: null };
const holds: WorldPhysicsResult = {
  id: 'wp_1', status: 'holds', scenario: 'people',
  headline: 'It held under people standing on it — passed the checks we ran; the closest check used 0.3% of its capacity (deck).',
  stated: { people: 10, totalWeightN: 7848, udlNPerM: 1308, spanM: 6 },
  closeness: { utilization: 0.002943, pct: 0.3, check: 'p: M1 von Mises ≤ Fy / 1', partName: 'deck', demand: 735750, capacity: 250000000, unit: 'Pa' },
  parts: [{ id: 'DECK', name: 'deck' }],
  envelopeM: { widthM: 6, depthM: 1.2, heightM: 0.2 },
  gameLoad,
};
const fails: WorldPhysicsResult = {
  id: 'wp_2', status: 'fails', scenario: 'cart',
  headline: "It can't hold under a cart crossing: deck failed first",
  stated: { totalWeightN: 4905 },
  failing: { partId: 'DECK', partName: 'deck', check: 'c: M1a von Mises ≤ Fy / 1',
    demand: 1471500000, capacity: 250000000, unit: 'Pa', utilization: 5.886, adjacentPartIds: [] },
  animation: { startPartId: 'DECK', startPartName: 'deck', adjacentPartIds: [],
    timeline: [{ at: 0, phase: 'failed-first', partId: 'DECK' }, { at: 1, phase: 'fall', partId: null }],
    deterministic: true, note: 'Animation shows the engineering result; it is not a physics simulation.' },
  parts: [{ id: 'DECK', name: 'deck' }],
  envelopeM: { widthM: 6, depthM: 1.2, heightM: 0.2 },
  gameLoad,
};

let readState: { state: string; result: WorldPhysicsResult | null; history: WorldPhysicsResult[] };

beforeEach(() => {
  flagOn = true;
  readState = { state: 'not_checked', result: null, history: [] };
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'inhabit.physics-result') return { data: { ok: true, result: readState } };
    if (action === 'inhabit.physics-check') {
      const result = input.scenario === 'cart' ? fails : holds;
      readState = { state: 'current', result, history: [result] };
      return { data: { ok: true, result: { result } } };
    }
    if (action === 'inhabit.physics-place') {
      return { data: { ok: true, result: { buildingId: 'b1', state: readState.result?.status === 'fails' ? 'damaged' : 'standing' } } };
    }
    throw new Error(`unexpected ${action}`);
  });
});
afterEach(() => cleanup());

describe('WorldPhysicsPanel', () => {
  it('setting off hides the panel entirely', () => {
    flagOn = false;
    const { container } = render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(container.textContent).toBe('');
  });

  it('not checked: neither state, place disabled, Check first', async () => {
    render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(await screen.findByText(/Not checked yet/)).toBeInTheDocument();
    expect(screen.getByText(/no collapse or standing animation/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place in the world/ })).toBeDisabled();
    expect(screen.queryByText(/failed first/)).not.toBeInTheDocument();
  });

  it('holds: closeness, stated numbers, game-load badge separate, place works', async () => {
    render(<WorldPhysicsPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/Holds — passed the checks we ran/)).toBeInTheDocument();
    expect(screen.getByText(/10 people x 80 kg/)).toBeInTheDocument();
    expect(screen.getByText(/Closest check:/)).toBeInTheDocument();
    expect(screen.getByText(/NOT an engineering verdict/)).toBeInTheDocument();
    expect(screen.queryByText(/\bsafe\b|certified|guaranteed/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Place in the world/ }));
    expect(await screen.findByText(/Placed in concordia-hub at real size \(0, 0, 0 m\) — standing/)).toBeInTheDocument();
  });

  it('fails: named part, replay, not-a-simulation copy, damaged placement', async () => {
    render(<WorldPhysicsPanel buildId="bld_test" />);
    fireEvent.click(await screen.findByRole('radio', { name: /A cart crossing/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/Fails — failed the checks we ran/)).toBeInTheDocument();
    expect(screen.getByText(/deck failed first/)).toBeInTheDocument();
    expect(screen.getByText(/not a physics simulation/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Replay/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Place in the world/ }));
    expect(await screen.findByText(/damaged, because it failed the check/)).toBeInTheDocument();
  });

  it('superseded: old result is history only, place disabled', async () => {
    readState = { state: 'superseded', result: null, history: [{ ...holds, superseded: true }] };
    render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(await screen.findByText(/Not checked — design changed/)).toBeInTheDocument();
    expect(screen.getByText(/history only/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place in the world/ })).toBeDisabled();
    await waitFor(() => expect(screen.getByText(/Earlier checks \(1\)/)).toBeInTheDocument());
  });
});

// ---- F6 pass 2 (audit 1 defects 5,6,10 panel side) ----
describe('WorldPhysicsPanel pass2', () => {
  it('loading is not "not checked yet"; read error is shown, place disabled', async () => {
    let resolveRead: (v: unknown) => void = () => {};
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'inhabit.physics-result') return new Promise((res) => { resolveRead = res; });
      throw new Error(`unexpected ${action}`);
    });
    render(<WorldPhysicsPanel buildId="bld_test" />);
    expect((await screen.findAllByText(/Reading the stored result/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Not checked yet/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place in the world/ })).toBeDisabled();
    resolveRead({ data: { ok: false, error: 'boom', message: 'stored result unreadable' } });
    expect(await screen.findByText(/stored result unreadable/)).toBeInTheDocument();
    expect(screen.queryByText(/Not checked yet/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place in the world/ })).toBeDisabled();
  });

  it('changing world clears the previous result until the new read lands', async () => {
    readState = { state: 'current', result: holds, history: [holds] };
    let resolveRead: (v: unknown) => void = () => {};
    let reads = 0;
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'inhabit.physics-result') {
        reads += 1;
        if (reads === 1) return { data: { ok: true, result: readState } };
        return new Promise((res) => { resolveRead = res; });
      }
      throw new Error(`unexpected ${action}`);
    });
    render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(await screen.findByText(/Holds — passed/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('World'), { target: { value: 'other-world' } });
    expect(screen.queryByText(/Holds — passed/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place in the world/ })).toBeDisabled();
    resolveRead({ data: { ok: true, result: { state: 'not_checked', result: null, history: [] } } });
    expect(await screen.findByText(/Not checked yet/)).toBeInTheDocument();
  });

  it('blank position and invalid people never send an invented value', async () => {
    readState = { state: 'current', result: holds, history: [holds] };
    render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(await screen.findByText(/Holds — passed/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Position x in metres'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Place in the world/ }));
    expect(await screen.findByText(/Position x is required/)).toBeInTheDocument();
    expect(lensRun.mock.calls.some((c) => c[1] === 'inhabit.physics-place')).toBe(false);
    fireEvent.change(screen.getByLabelText('How many people'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/whole number from 1 to 200/)).toBeInTheDocument();
    expect(lensRun.mock.calls.some((c) => c[1] === 'inhabit.physics-check')).toBe(false);
  });

  it('check key retained after a lost response, cleared after a confirmed refusal', async () => {
    const keys: string[] = [];
    let checks = 0;
    lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      if (action === 'inhabit.physics-result') return { data: { ok: true, result: readState } };
      if (action === 'inhabit.physics-check') {
        keys.push(String(input.idempotencyKey)); checks += 1;
        if (checks === 1) throw new Error('network lost');
        if (checks === 2) return { data: { ok: false, error: 'bad_people', message: 'people must be whole' } };
        readState = { state: 'current', result: holds, history: [holds] };
        return { data: { ok: true, result: { result: holds } } };
      }
      throw new Error(`unexpected ${action}`);
    });
    render(<WorldPhysicsPanel buildId="bld_test" />);
    await screen.findByText(/Not checked yet/);
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/network lost/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/people must be whole/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }));
    expect(await screen.findByText(/Holds — passed/)).toBeInTheDocument();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('history excludes the current result and names truncation; envelope stated', async () => {
    const older = { ...fails, id: 'wp_old', superseded: true };
    const current = { ...holds, representation: { glb: false,
      note: 'Placed building is the true-size envelope — no mesh (GLB) is carried for this check.' } };
    readState = { state: 'current', result: current, history: [current, older],
      historyTotal: 12, historyTruncated: true } as typeof readState;
    const { container } = render(<WorldPhysicsPanel buildId="bld_test" />);
    expect(await screen.findByText(/no mesh \(GLB\)/)).toBeInTheDocument();
    expect(await screen.findByText(/Earlier checks \(showing 1 of 11\)/)).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('text-xs');
  });

  it('scene caps parts, keeps failing target, positive widths, text at least 14', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `P${i}`, name: `part-${i}` }));
    const r = { ...fails, parts: many,
      failing: { ...fails.failing!, partId: 'P19', partName: 'part-19' } };
    readState = { state: 'current', result: r, history: [r] };
    const { container } = render(<WorldPhysicsPanel buildId="bld_test" />);
    expect((await screen.findAllByText(/failed first/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/\+12 more parts not drawn/)).toBeInTheDocument();
    for (const rect of container.querySelectorAll('rect')) {
      expect(Number(rect.getAttribute('width'))).toBeGreaterThan(0);
    }
    for (const t of container.querySelectorAll('text')) {
      expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(14);
    }
  });

  it('Improve opens the same design edit controls', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<>
      <div data-testid="build-settings"><button type="button">Loads and settings</button>
        <input aria-label="Deck height" /></div>
      <WorldPhysicsPanel buildId="bld_test" />
    </>);
    await screen.findByText(/Not checked yet/);
    fireEvent.click(screen.getByRole('button', { name: /Improve this design/ }));
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText('Deck height'));
  });

  it('offers the worlds that exist, starting at the hub', async () => {
    readState = { ...readState, worlds: [{ id: 'concordia-hub', name: 'Concordia Hub' }, { id: 'tunya', name: 'Tunya' }] } as typeof readState;
    render(<WorldPhysicsPanel buildId="b1" />);
    await screen.findByRole('option', { name: 'Tunya' });
    expect(screen.getByLabelText('World')).toHaveValue('concordia-hub');
    fireEvent.change(screen.getByLabelText('World'), { target: { value: 'tunya' } });
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('conkay_design', 'inhabit.physics-result', { buildId: 'b1', worldId: 'tunya' }));
  });
});
