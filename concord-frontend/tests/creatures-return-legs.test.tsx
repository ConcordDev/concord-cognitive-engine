/**
 * Creatures return leg 2 (R4 re-walk): the published record carried
 * the bred creature's identity and schematic but showed no creature
 * ID anywhere. The Your creatures row now names it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/creatures/CreaturePortraitThumb', () => ({
  CreaturePortraitThumb: () => null,
}));

import { PopulationsPanel } from '@/components/creatures/PopulationsPanel';

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'roster') return { data: { ok: true, result: { ok: true, populations: [] } } };
    if (action === 'creature-list-mine') {
      return {
        data: {
          ok: true,
          result: {
            ok: true,
            creatures: [{
              dtuId: 'dtu_1', creatureId: 'crt_1d5e28d9a4', name: 'Bred hybrid',
              species_id: 'wolf_deer_hybrid', kind: 'authored', topology: 'quadruped',
              visibility: 'public', spawnCount: 0,
            }],
          },
        },
      };
    }
    return { data: { ok: true, result: { ok: true } } };
  });
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: false }) })));
});

describe('Creatures leg 2 — published record names its creature', () => {
  it('the Your creatures row shows the creature ID', async () => {
    render(<PopulationsPanel worldId="concordia-hub" />);
    expect(await screen.findByText(/crt_1d5e28d9a4/)).toBeTruthy();
  });
});
