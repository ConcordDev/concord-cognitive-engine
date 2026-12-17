/**
 * One Workshop — passage-anchored comments in the Galley inspector and the
 * Poetry Workshop. The server is the record: a remount refetches.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { CwBinderPanel } from '@/components/creative-writing/CwBinderPanel';
import { PoetryWorkshop } from '@/components/poetry/PoetryWorkshop';
import { anchorLabel, commentTime, highlightSegments, liveRange, selectionWithin } from '@/lib/writing/passage-comments';

const SCENE = 'The door opened slowly. Mara stepped inside and listened.';
const POEM = 'An old silent pond\nA frog jumps into the pond\nSplash silence again';
type Cm = Record<string, unknown>;
let store: Cm[];
let poemStore: Cm[];

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });

function impl(domain: string, name: string, input: Record<string, unknown>) {
  switch (name) {
    case 'project-get':
      return ok({
        chapters: [{ id: 'c1', title: 'Ch', order: 0 }],
        scenes: [{ id: 's1', projectId: 'p1', chapterId: 'c1', title: 'Scene 1', synopsis: '', status: 'draft',
          content: SCENE, wordCount: 10, povCharacterId: null, order: 0, threadIds: [] }],
        characters: [] });
    case 'thread-list': return ok({ threads: [] });
    case 'snapshot-list': return ok({ snapshots: [] });
    case 'scene-comment-list': return ok({ comments: store });
    case 'scene-comment-add': {
      const a = input.anchor as { start: number; end: number; quote: string } | null;
      store.push({ id: `c${store.length + 1}`, body: input.body, anchor: a, anchorState: a ? 'ok' : 'none',
        authorName: 'Ann', createdAt: '2025-03-04T15:30:00.000Z', canDelete: true });
      return ok({});
    }
    case 'scene-comment-delete': store = store.filter((c) => c.id !== input.id); return ok({});
    case 'poem-list': return ok({ poems: [] });
    case 'workshop-list': return ok({ shares: [{ id: 'ws1', title: 'Pond', ownerName: 'Ann', form: 'haiku', lineCount: 3, critiqueCount: poemStore.length, note: '', updatedAt: '' }] });
    case 'workshop-detail': return ok({ share: { id: 'ws1', title: 'Pond', ownerName: 'Ann', form: 'haiku', body: POEM, note: '', critiques: poemStore, createdAt: '' } });
    case 'workshop-critique': {
      const a = input.anchor as { start: number; end: number; quote: string } | null;
      poemStore.push({ id: `k${poemStore.length + 1}`, lineIndex: -1, comment: input.comment, kind: 'suggestion',
        criticName: 'Bea', createdAt: '2025-03-04T15:30:00.000Z', anchor: a, anchorState: a ? 'ok' : 'none', canDelete: true });
      return ok({});
    }
    case 'comment-delete': poemStore = poemStore.filter((c) => c.id !== input.id); return ok({});
    default: void domain; return ok({});
  }
}

beforeEach(() => {
  store = []; poemStore = [];
  lensRun.mockReset(); lensRun.mockImplementation(impl);
});

async function mountBinder() {
  const view = render(<CwBinderPanel projectId="p1" onChange={() => {}} />);
  await waitFor(() => screen.getByText('Scene 1', { selector: 'span.truncate' }));
  fireEvent.click(screen.getByText('Scene 1', { selector: 'span.truncate' }));
  await waitFor(() => screen.getByLabelText('Scene text'));
  return view;
}
function selectIn(ta: HTMLTextAreaElement, q: string) {
  ta.focus();
  ta.setSelectionRange(SCENE.indexOf(q), SCENE.indexOf(q) + q.length);
  fireEvent.select(ta);
}

describe('Galley comments', () => {
  it('comments on a selected passage; shows quote, author and local time; survives a remount', async () => {
    const v = await mountBinder();
    const ta = screen.getByLabelText('Scene text') as HTMLTextAreaElement;
    selectIn(ta, 'Mara stepped inside');
    fireEvent.change(screen.getByPlaceholderText('Comment on selection'), { target: { value: 'tighten' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Comment on selection' })); });
    await waitFor(() => screen.getByTestId('gl-comment'));
    const add = lensRun.mock.calls.find((c) => c[1] === 'scene-comment-add')![2];
    expect(add.anchor).toEqual({ start: SCENE.indexOf('Mara'), end: SCENE.indexOf('Mara') + 19, quote: 'Mara stepped inside' });
    const li = screen.getByTestId('gl-comment');
    expect(li.textContent).toContain('Mara stepped inside');
    expect(li.textContent).toContain('Ann');
    expect(li.textContent).toContain(commentTime('2025-03-04T15:30:00.000Z'));
    v.unmount();
    await mountBinder();
    await waitFor(() => expect(screen.getByTestId('gl-comment').textContent).toContain('tighten'));
  });

  it('clicking a comment selects (highlights) its passage in the editor', async () => {
    store = [{ id: 'c1', body: 'x', anchor: { start: 4, end: 8, quote: 'door' }, anchorState: 'ok', authorName: 'Ann', createdAt: '2025-03-04T15:30:00.000Z', canDelete: true }];
    await mountBinder();
    await waitFor(() => screen.getByTestId('gl-comment'));
    fireEvent.click(screen.getByRole('button', { name: 'Show passage: door' }));
    const ta = screen.getByLabelText('Scene text') as HTMLTextAreaElement;
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([4, 8]);
  });

  it('labels a comment on a changed passage and does not select any text', async () => {
    store = [{ id: 'c1', body: 'x', anchor: { start: 4, end: 8, quote: 'gone words' }, anchorState: 'changed', authorName: 'Ann', createdAt: '2025-03-04T15:30:00.000Z' }];
    await mountBinder();
    await waitFor(() => screen.getByTestId('gl-comment'));
    expect(screen.getByTestId('gl-comment').textContent).toContain('On a passage that was changed');
    expect(screen.getByTestId('gl-comment').textContent).toContain('gone words');
    fireEvent.click(screen.getByRole('button', { name: 'Show passage: gone words' }));
    const ta = screen.getByLabelText('Scene text') as HTMLTextAreaElement;
    expect(ta.selectionStart).toBe(ta.selectionEnd);
  });

  it('adds a whole-scene comment with no anchor when nothing is selected, and deletes', async () => {
    await mountBinder();
    fireEvent.change(screen.getByPlaceholderText('Comment on the scene'), { target: { value: 'overall' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    await waitFor(() => screen.getByTestId('gl-comment'));
    expect(lensRun.mock.calls.find((c) => c[1] === 'scene-comment-add')![2].anchor).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete comment' })); });
    await waitFor(() => expect(screen.queryByTestId('gl-comment')).toBeNull());
  });
});

describe('Poetry workshop comments', () => {
  async function open() {
    render(<PoetryWorkshop />);
    await waitFor(() => screen.getByText('Pond'));
    fireEvent.click(screen.getByText('Pond'));
    await waitFor(() => screen.getByTestId('workshop-poem'));
  }
  function selectPoem(q: string) {
    const el = screen.getByTestId('workshop-poem');
    const node = el.querySelector('span')!.firstChild as Text;
    const i = POEM.indexOf(q);
    const r = document.createRange();
    r.setStart(node, i); r.setEnd(node, i + q.length);
    const sel = window.getSelection()!;
    sel.removeAllRanges(); sel.addRange(r);
    fireEvent.mouseUp(el);
  }

  it('comments on a selected passage; shows quote, author, time; click highlights it', async () => {
    await open();
    selectPoem('frog jumps');
    expect(screen.getByTestId('workshop-target').textContent).toContain('frog jumps');
    fireEvent.change(screen.getByPlaceholderText('Leave a constructive note…'), { target: { value: 'sharp' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Comment on selection' })); });
    await waitFor(() => screen.getByTestId('workshop-critique'));
    const sent = lensRun.mock.calls.find((c) => c[1] === 'workshop-critique')![2];
    expect(sent.anchor).toEqual({ start: POEM.indexOf('frog'), end: POEM.indexOf('frog') + 10, quote: 'frog jumps' });
    const li = screen.getByTestId('workshop-critique');
    expect(li.textContent).toContain('frog jumps');
    expect(li.textContent).toContain('Bea');
    expect(li.textContent).toContain(commentTime('2025-03-04T15:30:00.000Z'));
    expect(screen.queryByTestId('workshop-highlight')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show passage: frog jumps' }));
    expect(screen.getByTestId('workshop-highlight').textContent).toBe('frog jumps');
    expect(screen.getByTestId('workshop-poem').textContent).toBe(POEM);
  });

  it('survives a remount (refetch) and labels a changed passage', async () => {
    poemStore = [{ id: 'k1', lineIndex: 1, comment: 'old', kind: 'question', criticName: 'Bea', createdAt: '2025-03-04T15:30:00.000Z',
      anchor: { start: 0, end: 5, quote: 'vanished' }, anchorState: 'changed', canDelete: true }];
    await open();
    expect(screen.getByTestId('workshop-critique').textContent).toContain('On a passage that was changed');
    fireEvent.click(screen.getByRole('button', { name: 'Show passage: vanished' }));
    expect(screen.queryByTestId('workshop-highlight')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete critique' })); });
    await waitFor(() => expect(screen.queryByTestId('workshop-critique')).toBeNull());
  });
});

describe('passage-comments helpers', () => {
  it('liveRange / anchorLabel / highlightSegments', () => {
    const base = { id: 'a', body: 'b' };
    expect(liveRange({ ...base, anchor: { start: 1, end: 3, quote: 'bc' }, anchorState: 'moved' })).toEqual({ start: 1, end: 3, quote: 'bc' });
    expect(liveRange({ ...base, anchor: { start: 1, end: 3, quote: 'bc' }, anchorState: 'changed' })).toBeNull();
    expect(liveRange({ ...base, anchor: { start: -1, end: -1, quote: 'bc' }, anchorState: 'ok' })).toBeNull();
    expect(liveRange(base)).toBeNull();
    expect(anchorLabel(base)).toBe('On the whole piece');
    expect(anchorLabel({ ...base, anchor: { start: 0, end: 1, quote: 'a' }, anchorState: 'changed' })).toBe('On a passage that was changed');
    expect(anchorLabel({ ...base, anchor: { start: 0, end: 1, quote: 'a' }, anchorState: 'ok' })).toBe('On the passage');
    expect(highlightSegments('abcdef', { start: 2, end: 4, quote: 'cd' })).toEqual([
      { text: 'ab', mark: false }, { text: 'cd', mark: true }, { text: 'ef', mark: false }]);
    expect(highlightSegments('abcdef', { start: 2, end: 4, quote: 'zz' })).toEqual([{ text: 'abcdef', mark: false }]);
    expect(highlightSegments('abc', null)).toEqual([{ text: 'abc', mark: false }]);
    expect(commentTime(undefined)).toBe('');
    expect(commentTime('nope')).toBe('');
    expect(selectionWithin(null)).toBeNull();
  });
});
