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
vi.mock('@/components/sandbox/SandboxArena3D', () => ({ SandboxArena3D: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('next/navigation', () => ({ useSearchParams: () => null }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/lib/realtime/socket', () => ({
  connectSocket: () => {},
  getSocket: () => ({ emit: () => {} }),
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
});
