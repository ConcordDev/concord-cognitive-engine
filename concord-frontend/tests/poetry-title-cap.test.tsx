/** CB-1451 FIX-poetry-007 — the live page's own compose and edit title
 * inputs carry the 200 cap. The sweep fix capped the three panel
 * components (ComposePanel / PoemWorkspace / PoetryActionPanel), which
 * the one-page design does not mount for these flows. */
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
function route(_domain: string, macro: string, params: { query?: string; id?: string }) {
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

describe('poetry-007 — page title caps', () => {
  it('the compose title input carries maxLength 200', async () => {
    const view = render(<PoetryLens />);
    await view.findByRole('heading', { name: 'Opening Image' });
    fireEvent.click(view.getByText('+ New poem'));
    const input = await view.findByTestId('po-title');
    expect((input as HTMLInputElement).maxLength).toBe(200);
  });

  it('the inline edit title input carries maxLength 200', async () => {
    const view = render(<PoetryLens />);
    await view.findByRole('heading', { name: 'Opening Image' });
    fireEvent.click(view.getByText('Edit'));
    const input = await view.findByTestId('po-edit-title');
    expect((input as HTMLInputElement).maxLength).toBe(200);
  });
});
