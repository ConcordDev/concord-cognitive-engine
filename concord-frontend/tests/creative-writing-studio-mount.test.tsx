/**
 * Writing home = the studio. A manuscript opens straight into the binder
 * (no Edit step); corkboard / characters / targets / compile are one tab
 * click away; a new character shows up in the scene POV list; quick pages
 * remain for short pieces.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import CreativeWritingPage from '@/app/lenses/creative-writing/page';

type Proj = { id: string; title: string; genre: string; targetWords: number; body: string };
let projects: Proj[];
let characters: { id: string; name: string; role: string }[];

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });

function impl(_d: string, name: string, input: Record<string, unknown> = {}) {
  switch (name) {
    case 'project-list': return ok({ projects: projects.map((p) => ({ ...p })), count: projects.length });
    case 'project-create': {
      const p = { id: `p${projects.length + 1}`, title: String(input.title), genre: String(input.genre || 'fiction'),
        targetWords: Number(input.targetWords) || 0, body: String(input.body || '') };
      projects.push(p);
      return ok({ project: p });
    }
    case 'project-update': {
      const p = projects.find((x) => x.id === input.id)!;
      Object.assign(p, { title: input.title, body: input.body });
      return ok({ project: p });
    }
    case 'project-dashboard':
      return ok({ title: 'Book', wordCount: 5, targetWords: 0, chapters: 1, scenes: 1, characters: characters.length, threads: 0, byStatus: {} });
    case 'project-get':
      return ok({
        project: { id: input.id },
        chapters: [{ id: 'c1', title: 'Chapter One', order: 0 }],
        scenes: [{ id: 's1', projectId: input.id, chapterId: 'c1', title: 'Opening', synopsis: '', status: 'draft',
          content: 'It began.', wordCount: 2, povCharacterId: null, order: 0, threadIds: [] }],
        characters: characters.map((c) => ({ ...c })),
      });
    case 'thread-list': return ok({ threads: [] });
    case 'snapshot-list': return ok({ snapshots: [] });
    case 'scene-comment-list': return ok({ comments: [] });
    case 'note-list': return ok({ notes: [] });
    case 'character-list': return ok({ characters: characters.map((c) => ({ ...c })) });
    case 'character-relationships': return ok({ relationships: [] });
    case 'character-add':
      characters.push({ id: `k${characters.length + 1}`, name: String(input.name), role: String(input.role) });
      return ok({});
    case 'corkboard':
      return ok({ chapters: [{ id: 'c1', title: 'Chapter One', cards: [{ id: 's1', title: 'Opening', synopsis: '', status: 'draft', wordCount: 2 }] }], unfiled: [] });
    case 'target-progress':
      return ok({ totalWords: 5, projectTarget: 0, projectProgressPct: 0, documents: [], docsMet: 0, sceneTargetSum: 0 });
    default: return ok({});
  }
}

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(impl);
  projects = [];
  characters = [];
});

describe('Writing home mounts the studio', () => {
  it('EMPTY: lands on Manuscripts with a start-here empty state, not a page composer', async () => {
    const view = render(<CreativeWritingPage />);
    expect(await view.findByText('What are you writing?')).toBeInTheDocument();
    expect(view.getByRole('tab', { name: 'Manuscripts' })).toHaveAttribute('aria-selected', 'true');
    expect(view.queryByTestId('creative-writing-body-input')).toBeNull();
  });

  it('creating a manuscript lands in the binder with no Edit step', async () => {
    const view = render(<CreativeWritingPage />);
    fireEvent.change(await view.findByPlaceholderText('New manuscript title'), { target: { value: 'My Novel' } });
    fireEvent.click(view.getByRole('button', { name: /Manuscript$/ }));
    expect(await view.findByRole('heading', { name: 'Binder' })).toBeInTheDocument();
    expect(view.getByRole('tab', { name: 'Binder' })).toHaveAttribute('aria-selected', 'true');
    expect(lensRun.mock.calls.some((c) => c[1] === 'project-create')).toBe(true);
  });

  it('an existing manuscript opens straight into the binder; corkboard, characters, targets, compile are one click', async () => {
    projects = [{ id: 'p1', title: 'My Novel', genre: 'fiction', targetWords: 0, body: '' }];
    const view = render(<CreativeWritingPage />);
    expect(await view.findByRole('heading', { name: 'Binder' })).toBeInTheDocument();

    fireEvent.click(view.getByRole('tab', { name: 'Corkboard' }));
    expect(await view.findByText('Opening')).toBeInTheDocument();

    fireEvent.click(view.getByRole('tab', { name: 'Characters' }));
    expect(await view.findByPlaceholderText('Name')).toBeInTheDocument();

    fireEvent.click(view.getByRole('tab', { name: 'Targets' }));
    expect(await view.findByText('Project progress')).toBeInTheDocument();

    fireEvent.click(view.getByRole('tab', { name: 'Compile' }));
    expect(await view.findByText('Plain text')).toBeInTheDocument();
  });

  it('studio tabs are a real tablist and respond to arrow keys', async () => {
    projects = [{ id: 'p1', title: 'My Novel', genre: 'fiction', targetWords: 0, body: '' }];
    const view = render(<CreativeWritingPage />);
    await view.findByRole('heading', { name: 'Binder' });
    const studio = view.getByRole('tablist', { name: 'Manuscript studio' });
    const binderTab = within(studio).getByRole('tab', { name: 'Binder' });
    fireEvent.keyDown(binderTab, { key: 'ArrowRight' });
    expect(within(studio).getByRole('tab', { name: 'Corkboard' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(within(studio).getByRole('tab', { name: 'Corkboard' }), { key: 'End' });
    expect(within(studio).getByRole('tab', { name: 'Compile' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(within(studio).getByRole('tab', { name: 'Compile' }), { key: 'ArrowRight' });
    expect(within(studio).getByRole('tab', { name: 'Binder' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(within(studio).getByRole('tab', { name: 'Binder' }), { key: 'ArrowLeft' });
    expect(within(studio).getByRole('tab', { name: 'Compile' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(within(studio).getByRole('tab', { name: 'Compile' }), { key: 'Home' });
    expect(within(studio).getByRole('tab', { name: 'Binder' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(within(studio).getByRole('tab', { name: 'Binder' }), { key: 'x' });
    expect(within(studio).getByRole('tab', { name: 'Binder' })).toHaveAttribute('aria-selected', 'true');
  });

  it('B6: a character created in the Characters tab appears in the scene POV list', async () => {
    projects = [{ id: 'p1', title: 'My Novel', genre: 'fiction', targetWords: 0, body: '' }];
    const view = render(<CreativeWritingPage />);
    await view.findByRole('heading', { name: 'Binder' });
    fireEvent.click(await view.findByText('Opening', { selector: 'span.truncate' }));
    const pov = await view.findByLabelText('Scene point of view');
    expect(within(pov).queryByText('POV: Mara')).toBeNull();

    fireEvent.click(view.getByRole('tab', { name: 'Characters' }));
    fireEvent.change(await view.findByPlaceholderText('Name'), { target: { value: 'Mara' } });
    fireEvent.click(view.getByRole('button', { name: /^Character$/ }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'character-add')).toBe(true));

    fireEvent.click(view.getByRole('tab', { name: 'Binder' }));
    fireEvent.click(await view.findByText('Opening', { selector: 'span.truncate' }));
    const pov2 = await view.findByLabelText('Scene point of view');
    expect(within(pov2).getByText('POV: Mara')).toBeInTheDocument();
  });
});

describe('Quick pages', () => {
  it('lists existing pages and edits keep the editor open with Saved hh:mm (S3), serif prose, no gutter or placeholder comment (S5)', async () => {
    projects = [{ id: 'p1', title: 'Old page', genre: 'fiction', targetWords: 0, body: 'Old text.' }];
    const view = render(<CreativeWritingPage />);
    await view.findByRole('heading', { name: 'Binder' });
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    expect(view.getByRole('tab', { name: 'Quick pages' })).toHaveAttribute('aria-selected', 'true');
    expect(await view.findByRole('heading', { name: 'Old page' })).toBeInTheDocument();
    fireEvent.click(view.getByTestId('edit-page-p1'));
    const body = await view.findByTestId('creative-writing-body-input');
    expect(body.getAttribute('placeholder') || '').not.toMatch(/\/\/|write here/i);
    expect(view.queryAllByRole('listitem').filter((li) => /^\d+$/.test(li.textContent || ''))).toHaveLength(0);
    fireEvent.change(body, { target: { value: 'Old text, revised.' } });
    fireEvent.click(view.getByRole('button', { name: 'Save page' }));
    await waitFor(() => expect(view.getByTestId('creative-writing-savebar-status')).toHaveTextContent(/^Saved \d{2}:\d{2}$/));
    expect(view.getByTestId('creative-writing-body-input')).toHaveValue('Old text, revised.');
    expect(view.queryByRole('heading', { name: 'Binder' })).toBeNull();
  });

  it('empty cabinet: Quick pages opens the composer right away', async () => {
    const view = render(<CreativeWritingPage />);
    await view.findByText('What are you writing?');
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    const body = await view.findByTestId('creative-writing-body-input');
    await waitFor(() => expect(body).toHaveFocus());
  });
});
