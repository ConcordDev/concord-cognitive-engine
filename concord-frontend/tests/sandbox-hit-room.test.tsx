/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * FIX-sandbox-001 — attacks resolved server-side but aggregate HP and
 * the Hit Log never changed. combat:hit is emitted to the attacker's
 * world room (`world:sandbox_<uid>`); the sandbox page subscribed
 * without ever joining that room, so the hit event never arrived.
 * Pin: after enterArena resolves, the page joins its arena world room,
 * and a combat:hit for one of its dummies moves aggregate HP + Hit Log.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
const socketMock = {
  handlers: {} as Record<string, (data: unknown) => void>,
  joinRoom: vi.fn(),
  leaveRoom: vi.fn(),
  emit: vi.fn(),
};
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/sandbox/SandboxRepos', () => ({ SandboxRepos: () => null }));
vi.mock('@/components/sandbox/LoadoutPicker', () => ({ LoadoutPicker: () => null }));
vi.mock('@/components/sandbox/DummyPresetPanel', () => ({ DummyPresetPanel: () => null }));
vi.mock('@/components/sandbox/TelemetryOverlay', () => ({ TelemetryOverlay: () => null }));
vi.mock('@/components/sandbox/ReplayPanel', () => ({ ReplayPanel: () => null }));
vi.mock('@/components/sandbox/SandboxArena3D', () => ({
  SandboxArena3D: ({ dummies, onHitDummy }: { dummies: { id: string }[]; onHitDummy: (id: string) => void }) => (
    <button onClick={() => dummies[0] && onHitDummy(dummies[0].id)}>hit-dummy</button>
  ),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('next/navigation', () => ({ useSearchParams: () => null }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/lib/realtime/socket', () => ({
  connectSocket: () => {},
  getSocket: () => ({ emit: (...args: unknown[]) => socketMock.emit(...args) }),
  subscribe: (event: string, cb: (data: unknown) => void) => {
    socketMock.handlers[event] = cb;
    return () => {};
  },
  joinRoom: (room: string) => socketMock.joinRoom(room),
  leaveRoom: (room: string) => socketMock.leaveRoom(room),
}));

import SandboxPage from '@/app/lenses/sandbox/page';

const arenaResult = (count: number, hp = 100) => ({
  data: {
    ok: true,
    result: {
      cityId: 'sandbox_u1',
      dummies: Array.from({ length: count }, (_, i) => ({ index: i, npcId: `sandbox_u1_dummy_${i}`, hp })),
    },
  },
});

beforeEach(() => {
  lensRunMock.mockReset();
  socketMock.joinRoom.mockReset();
  socketMock.leaveRoom.mockReset();
  socketMock.emit.mockReset();
  socketMock.handlers = {};
});

describe('FIX-sandbox-001 arena hit delivery', () => {
  it('joins the arena world room and applies combat:hit to HP and Hit Log', async () => {
    lensRunMock.mockResolvedValue(arenaResult(3));
    render(<SandboxPage />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(socketMock.joinRoom).toHaveBeenCalledWith('world:sandbox_u1');
    expect(screen.getByText('aggregate HP: 300/300')).toBeInTheDocument();

    await act(async () => {
      socketMock.handlers['combat:hit']?.({
        attackerId: 'u1',
        targetId: 'sandbox_u1_dummy_0',
        damage: 12,
        targetHealth: 88,
      });
    });

    expect(screen.getByText('aggregate HP: 288/300')).toBeInTheDocument();
    expect(screen.getByText(/u1 → sandbox_u1_dummy_0 \(12\)/)).toBeInTheDocument();
  });

  it('holds an attack clicked during the post-Reset sync and emits it when the sync lands, re-joining the room', async () => {
    lensRunMock.mockResolvedValue(arenaResult(3));
    render(<SandboxPage />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(socketMock.joinRoom).toHaveBeenCalledTimes(1);

    // Reset starts a sync that stays in flight.
    let resolveReset: (v: unknown) => void = () => {};
    lensRunMock.mockImplementation(
      () => new Promise((res) => { resolveReset = res; }),
    );
    await act(async () => {
      screen.getByText('Reset').click();
    });

    // Attack during the mid-respawn window: held, not emitted.
    await act(async () => {
      screen.getByText('hit-dummy').click();
    });
    expect(socketMock.emit).not.toHaveBeenCalledWith('combat:attack', expect.anything());

    // Sync lands: room re-joined and the held attack emitted.
    await act(async () => {
      resolveReset(arenaResult(3));
      await Promise.resolve();
    });
    expect(socketMock.joinRoom).toHaveBeenCalledTimes(2);
    expect(socketMock.joinRoom).toHaveBeenLastCalledWith('world:sandbox_u1');
    expect(socketMock.emit).toHaveBeenCalledWith(
      'combat:attack',
      expect.objectContaining({ targetId: 'sandbox_u1_dummy_0' }),
    );
  });
});
