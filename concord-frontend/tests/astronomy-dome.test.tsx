/// <reference types="@testing-library/jest-dom/vitest" />
// Sky The Dome (approved look 2026-12-22 08:57 ET). Rooms once,
// dial azimuth, slit shut refusal, no invented location/weather.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { Dome } from '@/components/astronomy/Dome';

const BOARD = {
  needsLocation: false, observer: { latitude: 41.7, longitude: -73.9 }, when: '2026-12-24T05:00:00.000Z',
  objects: [
    { name: 'Jupiter', kind: 'planet', altitude: 42.1, azimuth: 210.5, visible: true, sunSeparationDeg: 120 },
    { name: 'Vega', kind: 'star', constellation: 'Lyra', magnitude: 0, altitude: -12, azimuth: 320, visible: false, sunSeparationDeg: 80 },
  ],
  visibleCount: 1,
  selected: { name: 'Jupiter', kind: 'planet', altitude: 42.1, azimuth: 210.5, visible: true, sunSeparationDeg: 120, slitOpen: true, refusal: null },
  dial: { azimuth: 210.5, altitude: 42.1, slitOpen: true },
  sun: { altitude: -40, azimuth: 20 },
  moon: { altitude: 10, azimuth: 100, illumination: 0.53, phase: 'Waxing Gibbous', visible: true },
  skyState: 'dark',
  night: { sunset: '2026-12-23T21:30:00.000Z', astroDusk: '2026-12-23T23:00:00.000Z', astroDawn: '2026-12-24T10:30:00.000Z', sunrise: '2026-12-24T12:15:00.000Z', moonrise: null, moonset: null, basis: 'sampled' },
  targets: [], observations: [], sessions: [], equipment: [], wishlist: [], events: [],
  catalog: [{ id: 'M42', name: 'Orion Nebula', type: 'nebula', constellation: 'Orion', magnitude: 4 }],
  catalogNote: 'Built-in Messier catalogue names/types/magnitudes only — it carries no coordinates.',
  mount: null, queue: [],
  counts: { targets: 0, observations: 0, sessions: 0, equipment: 0, wishlist: 0, events: 0, queuedCommands: 0 },
  basis: 'Positions computed from ephemeris math for the supplied observer location and time.',
  note: 'Dome dial turns to the server azimuth; slit opens only above the horizon.',
};

beforeEach(() => {
  localStorage.clear();
  lensRun.mockReset();
  lensRun.mockImplementation(async (arg: any) => {
    const action = typeof arg === 'object' ? arg.action : arg;
    if (action === 'dome-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

describe('sky dome', () => {
  it('rooms once, dial azimuth and slit open from server board', async () => {
    render(<Dome />);
    await screen.findByText(/Dial 210\.5° az/);
    for (const tab of ['Tonight', 'Targets', 'Log', 'Passes/Launches', 'Planner']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/dark sky · 1 objects up · Moon 53% lit/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Queue slew to Jupiter' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Oswestry|firmware|az -18/i);
  });

  it('below-horizon selection keeps slit shut with reason, slew disabled', async () => {
    lensRun.mockImplementation(async () => ({
      data: { ok: true, result: {
        ...BOARD,
        selected: { name: 'Vega', kind: 'star', altitude: -12, azimuth: 320, visible: false, sunSeparationDeg: 80, slitOpen: false, refusal: 'Vega is below the horizon (-12°) at this time and place — slit stays shut.' },
        dial: { azimuth: 320, altitude: -12, slitOpen: false },
      } },
    }));
    render(<Dome />);
    await screen.findByText(/below the horizon \(-12°\)/);
    expect(screen.getByText(/slit SHUT/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Queue slew to Vega' })).toBeDisabled();
  });

  it('targets room catalog carries no coordinate claim', async () => {
    render(<Dome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Targets' }));
    expect(await screen.findByText(/names\/types\/magnitudes only/)).toBeTruthy();
    expect(screen.getByText(/M42 — Orion Nebula/)).toBeTruthy();
  });

  it('inlineError on every call; raw codes humanised inline (lens 19)', async () => {
    lensRun.mockImplementation(async (arg: any) => {
      if (arg.action === 'dome-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'invalid_input' } };
    });
    render(<Dome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Queue slew to Jupiter' }));
    expect(await screen.findByText(/nothing was saved/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/invalid_input/);
    for (const call of lensRun.mock.calls) expect(call[0].inlineError).toBe(true);
  });

  it('unknown target refusal shown, no substitute slew; export privacy truthful (AUDIT-19)', async () => {
    lensRun.mockImplementation(async () => ({
      data: { ok: true, result: {
        ...BOARD, selected: null, dial: null,
        targetRefusal: '“VegaX” is not a planet, the Moon, or a catalogue bright star — no coordinates, nothing selected.',
      } },
    }));
    render(<Dome />);
    expect(await screen.findByText(/VegaX.*not a planet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Queue slew to/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText(/session locations and notes travel/i)).toBeTruthy();
    expect(screen.getByText(/observer coordinates, mount profile and co-observing rooms do not/i)).toBeTruthy();
  });

  it('session form sends chosen transparency, not a hardcoded value (lens 19)', async () => {
    lensRun.mockImplementation(async (arg: any) => {
      if (arg.action === 'dome-board') return { data: { ok: true, result: BOARD } };
      if (arg.action === 'session-create') return { data: { ok: true, result: { session: { date: '2026-12-23' }, board: BOARD } } };
      return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
    });
    render(<Dome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log' }));
    fireEvent.change(await screen.findByLabelText('Transparency'), { target: { value: 'excellent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record session' }));
    await screen.findByText(/Session recorded/);
    const call = lensRun.mock.calls.find((c: any) => c[0].action === 'session-create');
    expect(call[0].input.transparency).toBe('excellent');
  });
});

describe('dome themes', () => {
  it('Red light switches the whole dome to its red palette and back', async () => {
    render(<Dome />);
    const toggle = await screen.findByRole('button', { name: /Red light/ });
    const root = document.querySelector('.dm-root') as HTMLElement;
    expect(root).toBeTruthy();
    expect(root.getAttribute('data-red')).toBeNull();
    fireEvent.click(toggle);
    expect(root.getAttribute('data-red')).toBe('true');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(root.getAttribute('data-red')).toBeNull();
  });
});

describe('target delete asks first', () => {
  it('no window.confirm; Keep cancels; Delete target deletes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const withTarget = { ...BOARD, targets: [{ id: 'tg1', name: 'M42 TEST', type: 'nebula', ra: '', dec: '', observationCount: 0 }], counts: { ...BOARD.counts, targets: 1 } };
    lensRun.mockImplementation(async (arg: any) => (arg.action === 'dome-board'
      ? { data: { ok: true, result: withTarget } } : { data: { ok: true, result: { note: 'Done.', board: withTarget } } }));
    render(<Dome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Targets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const deletes = () => lensRun.mock.calls.filter(([a]: any[]) => a?.action === 'target-delete').length;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(deletes()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete target' }));
    await vi.waitFor(() => expect(deletes()).toBe(1));
    confirmSpy.mockRestore();
  });
});
