// Pull-1 FE pins (CB-1451 REOPENED slice, B7):
//  - FIX-crisis-ops-003 remainder: the ResourcePanel Save control disables
//    while the quantity is not a whole number from 1 to 1,000,000 (the
//    pristine panel enabled Save on name alone).
//  - FIX-creatures-002: PopulationsPanel lists the caller's own published
//    creatures via creature-list-mine (the pristine panel never called it
//    and rendered no such list).
//  - FIX-creatures-011: the Populations refresh control carries the 44px
//    minimum (min-h-11/min-w-11) instead of the 32px p-2 box.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ResourcePanel } from '@/components/crisis-ops/ResourcePanel';
import { PopulationsPanel } from '@/components/creatures/PopulationsPanel';

vi.mock('@/lib/api/client', () => ({
  lensRun: (domain: string, action: string) => {
    if (domain === 'crisis' && action === 'resources') {
      return Promise.resolve({ data: { ok: true, result: { resources: [], totals: { total: 0, deployed: 0, available: 0, kinds: 0 } } } });
    }
    if (domain === 'creatures' && action === 'roster') {
      return Promise.resolve({ data: { ok: true, result: { ok: true, populations: [] } } });
    }
    if (domain === 'creatures' && action === 'creature-list-mine') {
      return Promise.resolve({ data: { ok: true, result: { ok: true, creatures: [{ dtuId: 'dtu_pin', name: 'Pin Creature', species_id: 'fish', kind: null, topology: null, visibility: 'private', spawnCount: 2 }] } } });
    }
    return Promise.resolve({ data: { ok: true, result: { ok: true } } });
  },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.resolve({ json: () => Promise.resolve({ ok: false }) }));
});

describe('FIX-crisis-ops-003 — Save disables on an invalid quantity', () => {
  it('disables Save for qty 0 / empty and enables it for a valid qty', async () => {
    render(<ResourcePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Add asset/ }));
    const name = await screen.findByPlaceholderText(/asset name/i).catch(() => null);
    const nameInput = name || screen.getByPlaceholderText('Qty').closest('div')!.querySelector('input')!;
    fireEvent.change(nameInput, { target: { value: 'Pin Asset' } });
    const save = screen.getByRole('button', { name: /^Save$/ });
    const qty = screen.getByPlaceholderText('Qty');
    expect((save as HTMLButtonElement).disabled).toBe(true); // qty empty
    fireEvent.change(qty, { target: { value: '0' } });
    expect((save as HTMLButtonElement).disabled).toBe(true); // qty 0
    fireEvent.change(qty, { target: { value: '99999999999' } });
    expect((save as HTMLButtonElement).disabled).toBe(true); // qty too large
    fireEvent.change(qty, { target: { value: '5' } });
    expect((save as HTMLButtonElement).disabled).toBe(false); // valid
  });
});

describe('FIX-creatures-002 / 011 — PopulationsPanel', () => {
  it('lists the caller\u2019s own creatures from creature-list-mine', async () => {
    render(<PopulationsPanel worldId="world_pin" />);
    expect(await screen.findByText('Pin Creature')).toBeTruthy();
    expect(screen.getByText(/2 live spawns/)).toBeTruthy();
  });

  it('the refresh control carries the 44px minimum classes', async () => {
    render(<PopulationsPanel worldId="world_pin" />);
    const btn = await screen.findByRole('button', { name: /Refresh populations/ });
    expect(btn.className).toContain('min-h-11');
    expect(btn.className).toContain('min-w-11');
  });
});
