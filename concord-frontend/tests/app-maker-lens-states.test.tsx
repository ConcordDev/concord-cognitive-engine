/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * /lenses/app-maker — Lively Studio contract (approved look
 * 2026-12-22 17:47 ET). Replaces the old Studio/Compute/Apps/Packages
 * contract: rooms live once inside LivelyStudio, driven by kit-board
 * on the HYPHENATED 'app-maker' domain. Loading / error / empty /
 * populated states are genuine, driven by mocked kit-board shapes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import AppMakerLens from '@/app/lenses/app-maker/page';

const EMPTY = {
  total: 0, draftCount: 0, snapshottedCount: 0, projects: [], selected: null,
  steps: [1, 2, 3, 4, 5].map((n) => ({ n, label: `Step ${n}`, done: false, basis: 'No app yet' })),
  versionsDiff: [], starters: [{ id: 'inventory', label: 'Inventory', blurb: 'Stock' }],
  palette: [], fieldTypes: ['text'], workflowTriggers: [], workflowActions: [], connectorKinds: [],
  note: 'Draft until a snapshot is confirmed — no hosted link exists yet.',
};
const POPULATED = {
  ...EMPTY, total: 1, draftCount: 1,
  projects: [{ id: 'p1', name: 'My CRM TEST', state: 'Draft', pageCount: 1, partCount: 2, tableCount: 1, workflowCount: 0, versionCount: 0 }],
  selected: null,
};

beforeEach(() => { lensRunMock.mockReset(); });

describe('app-maker lens — Lively Studio states', () => {
  it('LOADING: role=status while kit-board is in flight, hyphenated domain', async () => {
    lensRunMock.mockImplementation(() => new Promise(() => {}));
    render(<AppMakerLens />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ domain: 'app-maker', action: 'kit-board', input: {}, inlineError: true }));
    expect(lensRunMock).not.toHaveBeenCalledWith(expect.objectContaining({ domain: 'appmaker' }));
  });
  it('EMPTY: honest no-apps state with starters', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: true, result: EMPTY } });
    render(<AppMakerLens />);
    expect(await screen.findByText(/No apps yet/)).toBeTruthy();
    expect(screen.getByText('Start something')).toBeTruthy();
  });
  it('ERROR: role=alert with the failure named', async () => {
    lensRunMock.mockRejectedValue(new Error('studio offline'));
    render(<AppMakerLens />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/studio offline/)).toBeTruthy();
  });
  it('POPULATED: real app row with draft state and counts', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: true, result: POPULATED } });
    render(<AppMakerLens />);
    expect(await screen.findByText('My CRM TEST')).toBeTruthy();
    expect(screen.getByText(/Draft · 1 pages · 2 saved parts/)).toBeTruthy();
  });
});
