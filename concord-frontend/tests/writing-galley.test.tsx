/**
 * The Galley (Writing restyle): tokens + fonts, no inline hex, focus mode,
 * page-list rows, full-text search, phone sheets.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/creative-writing/CreativeWritingSection', () => ({ CreativeWritingSection: () => null }));

import CreativeWritingPage from '@/app/lenses/creative-writing/page';
import { CwBinderPanel } from '@/components/creative-writing/CwBinderPanel';
import { WritingSearch } from '@/components/creative-writing/galley/WritingSearch';
import { countWords, editedLabel, firstLine, splitAround } from '@/components/creative-writing/galley/pageMeta';

const ROOT = path.resolve(__dirname, '..');
const GALLEY = path.join(ROOT, 'components/creative-writing/galley');

const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });

describe('tokens and fonts', () => {
  it('has a token file with the Galley variables, and the page imports it', () => {
    const css = fs.readFileSync(path.join(GALLEY, 'galley.css'), 'utf8');
    for (const v of ['--gl-paper: #f4f1ea', '--gl-ink: #1a1a1a', '--gl-lead: #6b6b6b', '--gl-green: #2f7d5b', '--gl-amber: #b7791f', '--gl-paper: #1b1a17', '--gl-ink: #ece8df']) {
      expect(css).toContain(v);
    }
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain('--gl-fade-ms: 120ms');
    expect(css).toContain('--gl-slide-ms: 180ms');
    const page = fs.readFileSync(path.join(ROOT, 'app/lenses/creative-writing/page.tsx'), 'utf8');
    expect(page).toContain("galley/galley.css");
    const section = fs.readFileSync(path.join(ROOT, 'components/creative-writing/CreativeWritingSection.tsx'), 'utf8');
    expect(section).toContain("galley/galley.css");
  });

  it('loads its three faces in one module', () => {
    const fonts = fs.readFileSync(path.join(GALLEY, 'fonts.ts'), 'utf8');
    expect(fonts).toMatch(/Literata/);
    expect(fonts).toMatch(/Figtree/);
    expect(fonts).toMatch(/Fragment_Mono/);
    expect(fs.readdirSync(path.join(ROOT, 'components/creative-writing')).filter((f) => f.endsWith('.ts'))).toEqual([]);
  });

  it('has no inline hex colour in any changed TSX', () => {
    const files = [
      ...fs.readdirSync(GALLEY).filter((f) => f.endsWith('.tsx')).map((f) => path.join(GALLEY, f)),
      path.join(ROOT, 'components/creative-writing/CwBinderPanel.tsx'),
      path.join(ROOT, 'components/creative-writing/CreativeWritingSection.tsx'),
      path.join(ROOT, 'components/writing/SaveBar.tsx'),
      path.join(ROOT, 'app/lenses/creative-writing/page.tsx'),
    ];
    for (const f of files) {
      expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

describe('pageMeta', () => {
  it('derives words, first line, edited label and plain-text matches', () => {
    expect(countWords('one two\nthree')).toBe(3);
    expect(firstLine('\n\n  The harbour light.  \nsecond')).toBe('The harbour light.');
    expect(firstLine('')).toBe('');
    expect(editedLabel(undefined)).toBe('');
    expect(editedLabel('not a date')).toBe('');
    expect(editedLabel('2026-12-17T14:05:00.000Z')).toMatch(/^Edited .+, \d{2}:\d{2}$/);
    expect(splitAround('Hello World', 'WORLD')).toEqual(['Hello ', 'World', '']);
    expect(splitAround('abc', '')).toEqual(['abc', '', '']);
    expect(splitAround('abc', 'z')).toEqual(['abc', '', '']);
  });
});

describe('Quick pages', () => {
  beforeEach(() => {
    lensRun.mockReset();
  });

  const pageRows = [
    { id: 'p1', title: 'Harbour notes', body: '\nThe light went out at dawn.\nNobody believed it.', updatedAt: '2026-12-17T14:05:00.000Z' },
    { id: 'p2', title: 'Empty one', body: '', updatedAt: '2026-12-16T09:00:00.000Z' },
  ];
  const mount = async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'project-list') return ok({ projects: pageRows, count: 2 });
      return ok({});
    });
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByRole('heading', { name: 'Harbour notes' });
    return view;
  };

  it('a row shows title, word count, last edited and first line, not the whole body', async () => {
    const view = await mount();
    expect(view.getByTestId('page-words-p1')).toHaveTextContent('9 words');
    expect(view.getByTestId('page-edited-p1')).toHaveTextContent(/^Edited /);
    expect(view.getByTestId('page-first-p1')).toHaveTextContent('The light went out at dawn.');
    expect(view.getByTestId('page-first-p1')).not.toHaveTextContent('Nobody');
    expect(view.getByTestId('page-first-p2')).toHaveTextContent(/No text yet/);
    expect(view.getByTestId('page-words-p2')).toHaveTextContent('0 words');
    // The full text is behind a disclosure, in prose type.
    expect(view.getByTestId('creative-writing-body-p1').closest('details')).not.toHaveAttribute('open');
  });

  it('row actions live in one menu', async () => {
    const view = await mount();
    const menu = view.getByLabelText('Actions for Harbour notes').closest('details') as HTMLElement;
    for (const id of ['edit-page-p1', 'export-json-p1', 'export-csv-p1']) {
      expect(within(menu).getByTestId(id)).toBeInTheDocument();
    }
  });

  it('puts the trail note in a tooltip, not at the top of the page', async () => {
    const view = await mount();
    const tip = view.getByTestId('creative-writing-trail-note');
    expect(tip).toHaveAttribute('title', expect.stringMatching(/pages written here do not appear there/i));
    expect(tip.className).toContain('gl-tip');
  });

  it('focus mode covers the page, Escape leaves, and the text is kept', async () => {
    const view = await mount();
    fireEvent.click(view.getByTestId('open-page-p1'));
    const body = (await view.findByTestId('creative-writing-body-input')) as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: 'Typed before focus.' } });
    fireEvent.click(view.getByTestId('writing-focus-enter'));
    const overlay = await view.findByTestId('writing-focus-overlay');
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay).toHaveAttribute('aria-modal', 'true');
    const inFocus = within(overlay).getByTestId('creative-writing-body-input') as HTMLTextAreaElement;
    expect(inFocus.value).toBe('Typed before focus.');
    expect(inFocus).toHaveFocus();
    expect(screen.getAllByTestId('creative-writing-body-input')).toHaveLength(1);
    fireEvent.change(inFocus, { target: { value: 'Typed in focus.' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('writing-focus-overlay')).toBeNull());
    expect((screen.getByTestId('creative-writing-body-input') as HTMLTextAreaElement).value).toBe('Typed in focus.');
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('the exit button also leaves focus mode', async () => {
    const view = await mount();
    fireEvent.click(view.getByTestId('open-page-p1'));
    await view.findByTestId('creative-writing-body-input');
    fireEvent.click(view.getByTestId('writing-focus-enter'));
    fireEvent.click(await view.findByTestId('writing-focus-exit'));
    await waitFor(() => expect(screen.queryByTestId('writing-focus-overlay')).toBeNull());
  });
});

describe('search', () => {
  beforeEach(() => lensRun.mockReset());

  it('sends the query to creative-writing.search and renders the snippets', async () => {
    lensRun.mockResolvedValue(ok({
      query: 'gulls', count: 2, total: 2, truncated: false,
      results: [
        { kind: 'page', id: 'p1', projectId: 'p1', projectTitle: 'Harbour', title: 'Harbour', matchIn: 'text', snippet: 'counted gulls every morning', wordCount: 11 },
        { kind: 'scene', id: 's1', projectId: 'm1', projectTitle: 'The Glass Tower', title: 'Arrival', matchIn: 'text', snippet: 'the gulls wheeled', wordCount: 40 },
      ],
    }));
    const onOpen = vi.fn();
    render(<WritingSearch onOpen={onOpen} />);
    fireEvent.change(screen.getByTestId('writing-search-input'), { target: { value: 'gulls' } });
    const hit = await screen.findByTestId('search-hit-s1');
    expect(lensRun).toHaveBeenCalledWith('creative-writing', 'search', { query: 'gulls' });
    expect(hit).toHaveTextContent('scene in The Glass Tower');
    expect(hit.querySelector('mark')).toHaveTextContent('gulls');
    expect(screen.getByTestId('search-hit-p1')).toHaveTextContent('quick page');
    fireEvent.click(hit);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'scene', id: 's1', projectId: 'm1' }));
    expect(screen.queryByTestId('writing-search-results')).toBeNull();
  });

  it('says so when nothing matches, shows a real error, and stays quiet when empty', async () => {
    lensRun.mockResolvedValueOnce(ok({ query: 'zzz', count: 0, total: 0, truncated: false, results: [] }));
    render(<WritingSearch onOpen={() => {}} />);
    const input = screen.getByTestId('writing-search-input');
    expect(screen.queryByTestId('writing-search-results')).toBeNull();
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(await screen.findByText(/Nothing matches/)).toBeInTheDocument();
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'STATE unavailable' } });
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('STATE unavailable');
    lensRun.mockRejectedValueOnce(new Error('network down'));
    fireEvent.change(input, { target: { value: 'abcd' } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('network down'));
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.queryByTestId('writing-search-results')).toBeNull();
  });

  it('reports a truncated list honestly', async () => {
    lensRun.mockResolvedValue(ok({ query: 'a', count: 1, total: 60, truncated: true, results: [
      { kind: 'page', id: 'p1', projectId: 'p1', projectTitle: 'x', title: 'x', matchIn: 'title', snippet: 'a', wordCount: 1 },
    ] }));
    render(<WritingSearch onOpen={() => {}} />);
    fireEvent.change(screen.getByTestId('writing-search-input'), { target: { value: 'a' } });
    expect(await screen.findByText(/Showing 1 of 60/)).toBeInTheDocument();
  });

  it('opening a quick-page hit on the page opens that page in the editor', async () => {
    lensRun.mockImplementation(async (_d: string, action: string, input?: { query?: string }) => {
      if (action === 'project-list') return ok({ projects: [{ id: 'p1', title: 'Harbour notes', body: 'Gulls at dawn.', updatedAt: '2026-12-17T14:05:00.000Z' }], count: 1 });
      if (action === 'search') return ok({ query: input?.query, count: 1, total: 1, truncated: false, results: [
        { kind: 'page', id: 'p1', projectId: 'p1', projectTitle: 'Harbour notes', title: 'Harbour notes', matchIn: 'text', snippet: 'Gulls at dawn.', wordCount: 3 },
      ] });
      return ok({});
    });
    const view = render(<CreativeWritingPage />);
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('creative-writing', 'project-list', {}));
    fireEvent.change(view.getByTestId('writing-search-input'), { target: { value: 'gulls' } });
    fireEvent.click(await view.findByTestId('search-hit-p1'));
    expect(await view.findByTestId('creative-writing-body-input')).toHaveValue('Gulls at dawn.');
    expect(view.getByRole('tab', { name: 'Quick pages' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('binder layout: three columns on desktop, sheets on a phone', () => {
  const scenes = [{
    id: 's1', projectId: 'p1', chapterId: 'c1', title: 'Scene 1', synopsis: 'A start', status: 'draft',
    content: 'one two three', wordCount: 3, povCharacterId: null, order: 0, threadIds: [],
  }];
  let snapshotWords = 3;
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async (_d: string, name: string) => {
      switch (name) {
        case 'project-get': return ok({ chapters: [{ id: 'c1', title: 'Ch', order: 0 }], scenes: scenes.map((s) => ({ ...s })), characters: [] });
        case 'thread-list': return ok({ threads: [] });
        case 'snapshot-list': return ok({ snapshots: [] });
        case 'scene-comment-list': return ok({ comments: [] });
        case 'snapshot-take': return ok({ snapshot: { id: 'sn1', title: 'Snapshot 1', wordCount: snapshotWords, takenAt: '2026-12-17T10:00:00Z' } });
        default: return ok({});
      }
    });
  });

  const mount = async (extra: Partial<React.ComponentProps<typeof CwBinderPanel>> = {}) => {
    const view = render(<CwBinderPanel projectId="p1" onChange={() => {}} {...extra} />);
    await screen.findByRole('heading', { name: 'Binder' });
    return view;
  };

  it('renders binder, manuscript and inspector regions, with the sheets closed by default', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    const studio = await screen.findByTestId('gl-studio');
    expect(within(studio).getByTestId('gl-binder')).toBeInTheDocument();
    expect(within(studio).getByTestId('gl-manuscript')).toBeInTheDocument();
    expect(within(studio).getByTestId('gl-inspector')).toBeInTheDocument();
    expect(studio).toHaveAttribute('data-binder', 'closed');
    expect(studio).toHaveAttribute('data-inspector', 'closed');
  });

  it('the Binder and Inspector buttons open their sheets, and Escape closes them', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    const studio = await screen.findByTestId('gl-studio');
    fireEvent.click(screen.getByRole('button', { name: 'Binder' }));
    expect(studio).toHaveAttribute('data-binder', 'open');
    fireEvent.click(screen.getByRole('button', { name: 'Inspector' }));
    expect(studio).toHaveAttribute('data-inspector', 'open');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(studio).toHaveAttribute('data-binder', 'closed');
    expect(studio).toHaveAttribute('data-inspector', 'closed');
    fireEvent.click(screen.getByRole('button', { name: 'Binder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close the binder' }));
    expect(studio).toHaveAttribute('data-binder', 'closed');
  });

  it('picking a scene from the binder sheet closes the sheet', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    const studio = await screen.findByTestId('gl-studio');
    fireEvent.click(screen.getByRole('button', { name: 'Binder' }));
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    expect(studio).toHaveAttribute('data-binder', 'closed');
  });

  it('collapses and restores the inspector on a wide screen', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    const studio = await screen.findByTestId('gl-studio');
    fireEvent.click(screen.getByRole('button', { name: 'Hide the inspector' }));
    expect(studio).toHaveAttribute('data-collapsed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Show inspector' }));
    expect(studio).toHaveAttribute('data-collapsed', 'false');
  });

  it('focus mode on a scene hides the in-page editor, keeps the text, and Escape returns', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    await screen.findByLabelText('Scene text');
    fireEvent.click(screen.getByTestId('writing-focus-enter'));
    const overlay = await screen.findByTestId('writing-focus-overlay');
    const ta = within(overlay).getByLabelText('Scene text') as HTMLTextAreaElement;
    expect(ta.value).toBe('one two three');
    expect(screen.getAllByLabelText('Scene text')).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('writing-focus-overlay')).toBeNull());
    expect((screen.getByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('one two three');
  });

  it('the proof strip appears only after the server confirms a snapshot', async () => {
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    await screen.findByLabelText('Scene text');
    expect(screen.queryByTestId('gl-proof-strip')).toBeNull();
    snapshotWords = 3;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Snapshot' })); });
    expect(await screen.findByTestId('gl-proof-strip')).toHaveTextContent('Snapshot kept · 3 words');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('gl-proof-strip')).toBeNull();
  });

  it('no proof strip when the server refuses the snapshot', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) => {
      if (name === 'snapshot-take') return { data: { ok: false, error: 'scene not found' } };
      if (name === 'project-get') return ok({ chapters: [{ id: 'c1', title: 'Ch', order: 0 }], scenes: scenes.map((s) => ({ ...s })), characters: [] });
      if (name === 'thread-list') return ok({ threads: [] });
      if (name === 'snapshot-list') return ok({ snapshots: [] });
      if (name === 'scene-comment-list') return ok({ comments: [] });
      return ok({});
    });
    await mount();
    fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
    await screen.findByLabelText('Scene text');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Snapshot' })); });
    expect(screen.queryByTestId('gl-proof-strip')).toBeNull();
  });

  it('lands on the scene a search hit asked for', async () => {
    await mount({ openSceneId: 's1' });
    expect((await screen.findByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('one two three');
  });
});
