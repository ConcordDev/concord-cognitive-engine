// FIX-billing-013 — the tab-chord pin. The walk found billing's 'g o'
// style chords inert: react-hotkeys-hook v5 splits sequences on '>'
// by default, so the platform's space-chord convention ('g o')
// parsed as one unmatchable key. useLensCommand now binds two-key
// space chords in the library's '>' sequence form. These pins hold
// the chord AND the regression guards: single keys and the spacebar
// binding must keep firing exactly as before.
//
// FIX-billing-013 leg 2: a single chord per test hid the real defect —
// the library shares ONE sequence accumulator across every hotkey in a
// comma-joined binding, so only the FIRST 'g x' chord in the string
// could ever complete (billing: only g,o fired live). The multi-chord
// pins below register all five billing chords (+ 'n') through
// useLensCommand exactly as the billing page does, and assert each one
// fires exactly once — in billing order and in reverse order, so the
// cure is order-independent, not order-swapping.

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { useLensCommand } from '@/hooks/useLensCommand';
import { KeyboardProvider } from '@/lib/keyboard';

function Harness({ commands }: { commands: { id: string; keys: string; onFire: () => void }[] }) {
  useLensCommand(
    commands.map((c) => ({ id: c.id, keys: c.keys, description: c.id, category: 'navigation' as const, action: c.onFire })),
    { lensId: 'billing' },
  );
  return <div>harness</div>;
}
const kd = (key: string, code: string) => fireEvent.keyDown(document.body, { key, code, bubbles: true });

describe('lens command chords (FIX-billing-013)', () => {
  it("pressing g then o fires the 'g o' command", () => {
    const onFire = vi.fn();
    render(<KeyboardProvider><Harness commands={[{ id: 'goto-overview', keys: 'g o', onFire }]} /></KeyboardProvider>);
    kd('g', 'KeyG');
    kd('o', 'KeyO');
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('a lone g does not fire the chord', () => {
    const onFire = vi.fn();
    render(<KeyboardProvider><Harness commands={[{ id: 'goto-overview', keys: 'g o', onFire }]} /></KeyboardProvider>);
    kd('g', 'KeyG');
    expect(onFire).not.toHaveBeenCalled();
  });

  it('single-key commands still fire', () => {
    const onFire = vi.fn();
    render(<KeyboardProvider><Harness commands={[{ id: 'browse-plans', keys: 'n', onFire }]} /></KeyboardProvider>);
    kd('n', 'KeyN');
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it("the ' ' spacebar binding still fires (meditation play/pause shape)", () => {
    const onFire = vi.fn();
    render(<KeyboardProvider><Harness commands={[{ id: 'play-pause', keys: ' ', onFire }]} /></KeyboardProvider>);
    fireEvent.keyDown(document.body, { key: ' ', code: 'Space', bubbles: true });
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('all five billing chords fire through useLensCommand in billing order', () => {
    const fires = {
      overview: vi.fn(),
      transactions: vi.fn(),
      subscriptions: vi.fn(),
      billing: vi.fn(),
      economy: vi.fn(),
      plans: vi.fn(),
    };
    render(
      <KeyboardProvider>
        <Harness
          commands={[
            { id: 'goto-overview', keys: 'g o', onFire: fires.overview },
            { id: 'goto-transactions', keys: 'g t', onFire: fires.transactions },
            { id: 'goto-subscriptions', keys: 'g s', onFire: fires.subscriptions },
            { id: 'goto-billing', keys: 'g b', onFire: fires.billing },
            { id: 'goto-economy', keys: 'g e', onFire: fires.economy },
            { id: 'billing-plans', keys: 'n', onFire: fires.plans },
          ]}
        />
      </KeyboardProvider>,
    );
    kd('g', 'KeyG');
    kd('o', 'KeyO');
    expect(fires.overview).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('t', 'KeyT');
    expect(fires.transactions).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('s', 'KeyS');
    expect(fires.subscriptions).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('b', 'KeyB');
    expect(fires.billing).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('e', 'KeyE');
    expect(fires.economy).toHaveBeenCalledTimes(1);
    kd('n', 'KeyN');
    expect(fires.plans).toHaveBeenCalledTimes(1);
    // No chord fired twice, and no chord fired on another chord's keys.
    expect(fires.overview).toHaveBeenCalledTimes(1);
    expect(fires.transactions).toHaveBeenCalledTimes(1);
    expect(fires.subscriptions).toHaveBeenCalledTimes(1);
    expect(fires.billing).toHaveBeenCalledTimes(1);
    expect(fires.economy).toHaveBeenCalledTimes(1);
  });

  it('chords fire in any registration order, not just the first (reversed billing order)', () => {
    const fires = {
      overview: vi.fn(),
      transactions: vi.fn(),
      subscriptions: vi.fn(),
      billing: vi.fn(),
      economy: vi.fn(),
      plans: vi.fn(),
    };
    render(
      <KeyboardProvider>
        <Harness
          commands={[
            { id: 'goto-economy', keys: 'g e', onFire: fires.economy },
            { id: 'goto-billing', keys: 'g b', onFire: fires.billing },
            { id: 'goto-subscriptions', keys: 'g s', onFire: fires.subscriptions },
            { id: 'goto-transactions', keys: 'g t', onFire: fires.transactions },
            { id: 'goto-overview', keys: 'g o', onFire: fires.overview },
            { id: 'billing-plans', keys: 'n', onFire: fires.plans },
          ]}
        />
      </KeyboardProvider>,
    );
    kd('g', 'KeyG');
    kd('e', 'KeyE');
    expect(fires.economy).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('o', 'KeyO');
    expect(fires.overview).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('t', 'KeyT');
    expect(fires.transactions).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('s', 'KeyS');
    expect(fires.subscriptions).toHaveBeenCalledTimes(1);
    kd('g', 'KeyG');
    kd('b', 'KeyB');
    expect(fires.billing).toHaveBeenCalledTimes(1);
    kd('n', 'KeyN');
    expect(fires.plans).toHaveBeenCalledTimes(1);
  });
});
