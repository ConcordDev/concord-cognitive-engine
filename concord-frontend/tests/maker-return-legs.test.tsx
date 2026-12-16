/**
 * Maker F-cycle-2 (R4 re-walk): the create form's only controls were
 * Name + Spec — creating required Enter in the Name field, named
 * nowhere — and Edit's save read "Save the name" though it saves the
 * whole make. The form now carries an explicit save button, and the
 * edit save says "Save changes".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensDraft', () => ({
  useLensDraft: (_lens: string, _key: string, opts: { initial: unknown }) => {
    const [value, setValue] = useState(opts.initial);
    return { value, setValue, clear: async () => setValue(opts.initial) };
  },
}));

import MakerPage from '@/app/lenses/maker/page';

let bench: Array<{ id: string; name: string; spec: string }>;

beforeEach(() => {
  bench = [{ id: 'make_1', name: 'Bench lamp', spec: 'oak base' }];
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_domain: string, action: string, input: Record<string, unknown>) => {
    if (action === 'list') return { data: { ok: true, result: { makes: bench } } };
    if (action === 'reclaimables') return { data: { ok: true, result: { projects: [] } } };
    if (action === 'create') {
      const make = { id: 'make_2', name: String(input.name), spec: String(input.spec || '') };
      bench = [...bench, make];
      return { data: { ok: true, result: { make } } };
    }
    if (action === 'update') {
      bench = bench.map((m) => (m.id === input.id ? { ...m, name: String(input.name), spec: String(input.spec) } : m));
      return { data: { ok: true, result: { make: bench.find((m) => m.id === input.id) } } };
    }
    return { data: { ok: true, result: {} } };
  });
});

describe('Maker F-cycle-2 — the form can be saved without Enter', () => {
  it('Create make button in the form creates the make', async () => {
    render(<MakerPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New make' }));
    fireEvent.change(screen.getByTestId('maker-name'), { target: { value: 'Stool' } });
    fireEvent.change(screen.getByTestId('maker-spec'), { target: { value: 'three legs' } });
    const createButtons = screen.getAllByRole('button', { name: 'Create make' });
    expect(createButtons.length).toBeGreaterThan(0);
    fireEvent.click(createButtons[0]);
    await waitFor(() => {
      const call = lensRunMock.mock.calls.find((c) => c[1] === 'create');
      expect(call?.[2]).toMatchObject({ name: 'Stool', spec: 'three legs' });
    });
  });

  it('Edit save reads Save changes and saves name + spec', async () => {
    render(<MakerPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull();
    fireEvent.change(screen.getByTestId('maker-spec'), { target: { value: 'walnut base' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);
    await waitFor(() => {
      const call = lensRunMock.mock.calls.find((c) => c[1] === 'update');
      expect(call?.[2]).toMatchObject({ id: 'make_1', name: 'Bench lamp', spec: 'walnut base' });
    });
  });
});
