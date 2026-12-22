/** Poetry: the in-flow save bar replaces the floating Save button. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import PoetryLens from '@/app/lenses/poetry/page';

function setup(createResult: 'ok' | 'fail') {
  const poems: { id: string; title: string; body: string }[] = [];
  lensRun.mockImplementation(async (_d: string, action: string, input?: { title?: string; body?: string }) => {
    if (action === 'poem-list') return { data: { ok: true, result: { poems: poems.map((p) => ({ id: p.id, title: p.title })), count: poems.length }, error: null } };
    if (action === 'poem-detail') {
      const p = poems.find((x) => x.id === (input as unknown as { id: string }).id);
      return { data: { ok: true, result: { poem: { ...p, tags: [] } }, error: null } };
    }
    if (action === 'workshop-list') return { data: { ok: true, result: { shares: [] }, error: null } };
    if (action === 'poem-create') {
      if (createResult === 'fail') return { data: { ok: false, result: null, error: 'disk_full' } };
      poems.push({ id: 'po1', title: input?.title || '', body: input?.body || '' });
      return { data: { ok: true, result: { poem: { id: 'po1' } }, error: null } };
    }
    throw new Error(action);
  });
}

async function openComposer(view: ReturnType<typeof render>) {
  fireEvent.click(await view.findByRole('button', { name: '+ New poem' }));
}

beforeEach(() => {
  lensRun.mockReset();
  window.localStorage.clear();
});

describe('poetry save bar', () => {
  it('renders in page flow, not inside a fixed element', async () => {
    setup('ok');
    const view = render(<PoetryLens />);
    const newBtn = await view.findByRole('button', { name: '+ New poem' });
    expect(newBtn.closest('.fixed')).toBeNull();
    fireEvent.click(newBtn);
    expect(view.getByRole('button', { name: 'Save poem' }).closest('.fixed')).toBeNull();
    expect(view.getByTestId('poetry-savebar-title')).toHaveTextContent('Untitled');
  });

  it('lines · words count updates as you type', async () => {
    setup('ok');
    const view = render(<PoetryLens />);
    await openComposer(view);
    expect(view.getByTestId('poetry-savebar-count')).toHaveTextContent('0 lines · 0 words');
    fireEvent.change(view.getByTestId('po-body'), { target: { value: 'one two\nthree' } });
    expect(view.getByTestId('poetry-savebar-count')).toHaveTextContent('2 lines · 3 words');
    expect(view.getByTestId('poetry-savebar-status')).toHaveTextContent('Unsaved changes');
  });

  it('shows Saved hh:mm after a resolved save', async () => {
    setup('ok');
    const view = render(<PoetryLens />);
    await openComposer(view);
    fireEvent.change(view.getByTestId('po-title'), { target: { value: 'Door' } });
    fireEvent.change(view.getByTestId('po-body'), { target: { value: 'The hinge held.' } });
    fireEvent.click(view.getByRole('button', { name: 'Save poem' }));
    await waitFor(() => expect(view.getByTestId('poetry-savebar-status')).toHaveTextContent(/^Saved \d{2}:\d{2}$/));
  });

  it('shows the server reason after a rejected save', async () => {
    setup('fail');
    const view = render(<PoetryLens />);
    await openComposer(view);
    fireEvent.change(view.getByTestId('po-title'), { target: { value: 'Door' } });
    fireEvent.change(view.getByTestId('po-body'), { target: { value: 'The hinge held.' } });
    fireEvent.click(view.getByRole('button', { name: 'Save poem' }));
    await waitFor(() => expect(view.getByTestId('poetry-savebar-status')).toHaveTextContent('disk_full'));
  });

  it('Ctrl+S (default prevented) and Cmd+Enter save while composing', async () => {
    setup('ok');
    const view = render(<PoetryLens />);
    await openComposer(view);
    fireEvent.change(view.getByTestId('po-title'), { target: { value: 'Door' } });
    fireEvent.change(view.getByTestId('po-body'), { target: { value: 'The hinge held.' } });
    const ev = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'poem-create')).toHaveLength(1));
    await waitFor(() => expect(view.getByTestId('poetry-savebar-status')).toHaveTextContent(/Saved/));

    await openComposer(view);
    fireEvent.change(view.getByTestId('po-title'), { target: { value: 'Two' } });
    fireEvent.change(view.getByTestId('po-body'), { target: { value: 'More.' } });
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'poem-create')).toHaveLength(2));
  });

  it('does not intercept Ctrl+S when not composing', async () => {
    setup('ok');
    const view = render(<PoetryLens />);
    await view.findByRole('button', { name: '+ New poem' });
    const ev = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});
