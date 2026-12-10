// §6-flagged fixer-authored gate for FIX-poetry-007 (B6).
// B3 SPLIT: the 200-character title cap holds, but no counter or
// limit text appears beside the Title field. Both page Title fields
// (compose and inline edit) must show the live count against 200.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/DTUExportButton', () => ({
  DTUExportButton: () => React.createElement('button', null, 'x'),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));

import PoetryLens from '@/app/lenses/poetry/page';

const ALL = [{ id: 'p1', title: 'Opening Image' }];
function route(_domain: string, macro: string) {
  if (macro === 'poem-list') {
    return Promise.resolve({ data: { ok: true, result: { poems: ALL, count: ALL.length }, error: null } });
  }
  if (macro === 'poem-detail') {
    return Promise.resolve({ data: { ok: true, result: { poem: { id: 'p1', title: 'Opening Image', body: 'a line', form: null, status: null, tags: [] } }, error: null } });
  }
  return Promise.resolve({ data: { ok: true, result: {}, error: null } });
}

beforeEach(() => {
  lensRun.mockReset();
  window.localStorage.clear();
  lensRun.mockImplementation(route);
});

describe('FIX-poetry-007 title counter', () => {
  it('compose Title shows a live counter against the 200 cap', async () => {
    const view = render(<PoetryLens />);
    await view.findByRole('heading', { name: 'Opening Image' });
    fireEvent.click(view.getByText('+ New poem'));
    const input = await view.findByTestId('po-title');
    expect(view.getByTestId('po-title-count').textContent).toBe('0/200');
    fireEvent.change(input, { target: { value: 'Hello' } });
    expect(view.getByTestId('po-title-count').textContent).toBe('5/200');
  });

  it('inline edit Title shows the counter for the existing title', async () => {
    const view = render(<PoetryLens />);
    await view.findByRole('heading', { name: 'Opening Image' });
    fireEvent.click(view.getByText('Edit'));
    await view.findByTestId('po-edit-title');
    expect(view.getByTestId('po-edit-title-count').textContent).toBe('13/200');
  });
});
