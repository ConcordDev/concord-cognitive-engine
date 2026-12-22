/**
 * CwBinderPanel autosave — typed text must never be lost to a scene switch,
 * a scenes refresh, or a closed tab; the status line reports the real result.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { CwBinderPanel } from '@/components/creative-writing/CwBinderPanel';

const mkScene = (id: string, title: string, content: string) => ({
  id, projectId: 'p1', chapterId: 'c1', title, synopsis: '', status: 'draft',
  content, wordCount: content.split(/\s+/).filter(Boolean).length,
  povCharacterId: null, order: 0, threadIds: [],
});

let scenes: ReturnType<typeof mkScene>[];
let failWrite: string | null;
let snapshotsFor: Record<string, { id: string; title: string; wordCount: number }[]>;

function impl(domain: string, name: string, input: Record<string, unknown>) {
  void domain;
  switch (name) {
    case 'project-get':
      return Promise.resolve({ data: { ok: true, result: {
        chapters: [{ id: 'c1', title: 'Ch', order: 0 }],
        scenes: scenes.map((s) => ({ ...s })), characters: [{ id: 'k1', name: 'Ann' }] } } });
    case 'thread-list': return Promise.resolve({ data: { ok: true, result: { threads: [] } } });
    case 'snapshot-list':
      return Promise.resolve({ data: { ok: true, result: { snapshots: snapshotsFor[input.sceneId as string] || [] } } });
    case 'scene-comment-list': return Promise.resolve({ data: { ok: true, result: { comments: [] } } });
    case 'scene-write':
      if (failWrite) return Promise.resolve({ data: { ok: false, error: failWrite } });
      return Promise.resolve({ data: { ok: true, result: {} } });
    default: return Promise.resolve({ data: { ok: true, result: {} } });
  }
}

const calls = (name: string) => lensRun.mock.calls.filter((c) => c[1] === name).map((c) => c[2] as Record<string, unknown>);
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

async function mount() {
  const view = render(<CwBinderPanel projectId="p1" onChange={() => {}} />);
  await flush();
  return view;
}
const pick = async (title: string) => {
  fireEvent.click(screen.getByText(title, { selector: 'span.truncate' }));
  await flush();
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  lensRun.mockReset();
  lensRun.mockImplementation(impl);
  scenes = [mkScene('s1', 'Scene 1', 'one'), mkScene('s2', 'Scene 2', 'two')];
  failWrite = null;
  snapshotsFor = {};
});
afterEach(() => { vi.useRealTimers(); });

describe('CwBinderPanel autosave', () => {
  it('keeps text across a quick scene switch and saves it on scene 2, not scene 1', async () => {
    await mount();
    await pick('Scene 2');
    type('Scene text', 'two plus new words');
    type('Scene title', 'Scene 2 renamed');
    await pick('Scene 1');
    expect(calls('scene-write')).toEqual([{ sceneId: 's2', content: 'two plus new words' }]);
    expect(calls('scene-update')[0]).toMatchObject({ sceneId: 's2', title: 'Scene 2 renamed' });
    expect((screen.getByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('one');
    await pick('Scene 2 renamed');
    expect((screen.getByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('two plus new words');
    expect((screen.getByLabelText('Scene title') as HTMLInputElement).value).toBe('Scene 2 renamed');
  });

  it('debounces: one save 1.5 s after the last keystroke, status goes Unsaved -> Saving -> Saved', async () => {
    await mount();
    await pick('Scene 1');
    type('Scene text', 'a');
    expect(screen.getByTestId('cw-save-status').textContent).toBe('Unsaved changes');
    await flush(1000);
    type('Scene text', 'a b');
    await flush(1000);
    expect(calls('scene-write')).toHaveLength(0);
    await flush(600);
    expect(calls('scene-write')).toEqual([{ sceneId: 's1', content: 'a b' }]);
    expect(screen.getByTestId('cw-save-status').textContent).toMatch(/^Saved \d/);
    await flush(5000);
    expect(calls('scene-write')).toHaveLength(1);
  });

  it('a scenes refresh while dirty does not clobber the draft', async () => {
    await mount();
    await pick('Scene 1');
    type('Scene text', 'unsaved prose');
    // Adding a scene triggers project-get again with unchanged server scenes.
    fireEvent.click(screen.getByText('Unfiled scene'));
    await flush();
    await pick('Scene 1');
    expect((screen.getByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('unsaved prose');
  });

  it('a failed save shows the reason and keeps the text dirty', async () => {
    failWrite = 'disk full';
    await mount();
    await pick('Scene 1');
    type('Scene text', 'precious');
    await flush(1600);
    expect(screen.getByTestId('cw-save-status').textContent).toContain('disk full');
    expect((screen.getByLabelText('Scene text') as HTMLTextAreaElement).value).toBe('precious');
    expect(screen.getByRole('button', { name: /Save scene/ })).toBeTruthy();
  });

  it('beforeunload is armed only while there is unsaved text', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    await mount();
    await pick('Scene 1');
    expect(add.mock.calls.some((c) => c[0] === 'beforeunload')).toBe(false);
    type('Scene text', 'x');
    expect(add.mock.calls.some((c) => c[0] === 'beforeunload')).toBe(true);
    await flush(1600);
    expect(remove.mock.calls.some((c) => c[0] === 'beforeunload')).toBe(true);
    add.mockRestore(); remove.mockRestore();
  });

  it('word count updates while typing, before any save', async () => {
    await mount();
    await pick('Scene 1');
    type('Scene text', 'one two three four five');
    expect(screen.getAllByText(/5 words/).length).toBeGreaterThan(0);
    expect(calls('scene-write')).toHaveLength(0);
  });

  it('clears the snapshot list immediately on scene switch', async () => {
    snapshotsFor = { s1: [{ id: 'sn1', title: 'Snap of one', wordCount: 1 }] };
    await mount();
    await pick('Scene 1');
    expect(screen.getByText('Snap of one')).toBeTruthy();
    lensRun.mockImplementation((d: string, n: string, i: Record<string, unknown>) =>
      n === 'snapshot-list' ? new Promise(() => {}) : impl(d, n, i));
    fireEvent.click(screen.getByText('Scene 2', { selector: 'span.truncate' }));
    expect(screen.queryByText('Snap of one')).toBeNull();
    expect(screen.queryByText('restore')).toBeNull();
  });

  it('move buttons are named Move up / Move down and show on keyboard focus', async () => {
    await mount();
    expect(screen.getAllByRole('button', { name: 'Move up' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Move down' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Collapse' })).toBeNull();
    const wrap = screen.getAllByRole('button', { name: 'Move up' })[0].parentElement!;
    expect(wrap.className).toContain('focus-within:opacity-100');
  });

  it('scene fields have accessible names', async () => {
    await mount();
    await pick('Scene 1');
    for (const n of ['Scene title', 'Scene status', 'Scene point of view', 'Scene synopsis', 'Scene text']) {
      expect(screen.getByLabelText(n)).toBeTruthy();
    }
  });
});
