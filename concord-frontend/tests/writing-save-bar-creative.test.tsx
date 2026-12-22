/** Creative Writing: the in-flow save bar replaces the floating Save button. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

vi.mock('@/components/creative-writing/CreativeWritingSection', () => ({ CreativeWritingSection: () => null }));
import CreativeWritingPage from '@/app/lenses/creative-writing/page';

function listed(projects: { id: string; title: string; body?: string }[]) {
  return { data: { ok: true, result: { projects, count: projects.length }, error: null } };
}

function setup(createResult?: 'ok' | 'fail') {
  const projects: { id: string; title: string; body: string }[] = [];
  lensRun.mockImplementation(async (_d: string, action: string, input?: { title?: string; body?: string }) => {
    if (action === 'project-list') return listed(projects);
    if (action === 'project-create') {
      if (createResult === 'fail') return { data: { ok: false, result: null, error: 'quota_exceeded' } };
      projects.push({ id: 'p1', title: input?.title || '', body: input?.body || '' });
      return { data: { ok: true, result: { project: { id: 'p1', title: input?.title, body: input?.body } }, error: null } };
    }
    return { data: { ok: true, result: {}, error: null } };
  });
}

beforeEach(() => lensRun.mockReset());

describe('creative writing save bar', () => {
  it('renders in page flow, not inside a fixed element', async () => {
    setup('ok');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    const save = await view.findByRole('button', { name: 'Save page' });
    expect(save.closest('.fixed')).toBeNull();
    expect(view.getByTestId('creative-writing-savebar')).toBeInTheDocument();
    expect(view.getByTestId('creative-writing-savebar-title')).toHaveTextContent('Untitled');
  });

  it('word count and title update while typing; status goes Unsaved', async () => {
    setup('ok');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByTestId('creative-writing-body-input');
    expect(view.getByTestId('creative-writing-savebar-count')).toHaveTextContent('0 words');
    fireEvent.change(view.getByTestId('creative-writing-body-input'), { target: { value: 'one two three' } });
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'My page' } });
    expect(view.getByTestId('creative-writing-savebar-count')).toHaveTextContent('3 words');
    expect(view.getByTestId('creative-writing-savebar-title')).toHaveTextContent('My page');
    expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent('Unsaved changes');
  });

  it('clicking Save shows Saved hh:mm after a resolved save', async () => {
    setup('ok');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByTestId('creative-writing-body-input');
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'T' } });
    fireEvent.click(view.getByRole('button', { name: 'Save page' }));
    await waitFor(() => expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent(/^Saved \d{2}:\d{2}$/));
    expect(lensRun.mock.calls.map((c) => c[1])).toContain('project-create');
  });

  it('shows the server reason after a rejected save', async () => {
    setup('fail');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByTestId('creative-writing-body-input');
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'T' } });
    fireEvent.click(view.getByRole('button', { name: 'Save page' }));
    await waitFor(() => expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent('quota_exceeded'));
    expect(view.getByTestId('creative-writing-savebar-status')).not.toHaveTextContent(/Saved/);
  });

  it('Ctrl+S (default prevented) and Cmd+Enter save while composing', async () => {
    setup('ok');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByTestId('creative-writing-body-input');
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'T' } });
    const ev = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'project-create')).toHaveLength(1));
    await waitFor(() => expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent(/Saved/));

    fireEvent.click(view.getByRole('button', { name: 'Start another page' }));
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'U' } });
    fireEvent.keyDown(view.getByTestId('creative-writing-body-input'), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'project-create')).toHaveLength(2));
  });

  it('shows the shortcut hint only while composing (stays after save)', async () => {
    setup('ok');
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByTestId('creative-writing-body-input');
    expect(view.getByText('Ctrl/⌘ S')).toBeInTheDocument();
    fireEvent.change(view.getByTestId('creative-writing-title'), { target: { value: 'T' } });
    fireEvent.click(view.getByRole('button', { name: 'Save page' }));
    await waitFor(() => expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent(/Saved/));
    // S3: the editor stays open after save, so the hint stays too.
    expect(view.getByText('Ctrl/⌘ S')).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'Back to pages' }));
    await view.findByRole('button', { name: '+ New page' });
    expect(view.queryByText('Ctrl/⌘ S')).toBeNull();
  });
});
