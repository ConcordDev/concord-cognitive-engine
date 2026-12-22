/**
 * FIX-game-002 — Rename on a playtest session is inert in the walked browser.
 *
 * The Rename button IS wired, but to a native window.prompt, which is
 * auto-dismissed in the automated browser the leg is walked in: the prompt
 * returns null immediately, the handler returns early, update is never
 * called, and no dialog, editor, or input ever appears. The cure replaces
 * the prompt with a DOM inline editor (Save/Cancel, blank Save named as a
 * cancellation in words, errors via the existing setError).
 *
 * The discriminating assertion is the DOM, not the handler: clicking
 * Rename must show an inline input pre-filled with the session title, and
 * window.prompt must never be called. On current main bytes the click
 * calls window.prompt and shows no input, so it fails on pristine and
 * passes with the cure.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  sessions: [
    { id: 's1', title: 'QA Playtest 0107', data: { level: 1, xp: 0, turns: [] } },
  ] as Array<{ id: string; title: string; data: Record<string, unknown> }>,
  update: vi.fn(async (_id: string, _patch: unknown) => {
    // Mirror the real persistence path: the mutation renames the artifact
    // in place, and the next render reads the new title from the list.
    const s = mocks.sessions.find((x) => x.id === _id);
    const patch = _patch as { title?: string };
    if (s && patch.title !== undefined) s.title = patch.title;
    return { ok: true };
  }),
  remove: vi.fn(async () => ({ ok: true })),
  create: vi.fn(async () => ({ ok: true, artifact: { id: 's2' } })),
}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: mocks.sessions,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: mocks.create,
    update: mocks.update,
    remove: mocks.remove,
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(async () => ({ ok: true, result: {} })) }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ ok: true, result: {} })),
}));

import { GameDesignLab } from '@/components/game/GameDesignLab';

function renderLab() {
  const view = render(<GameDesignLab />);
  fireEvent.click(view.getByRole('button', { name: /Playtest Sessions/ }));
  return view;
}

function openRename(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByRole('button', { name: 'Rename' }));
  return view.getByLabelText('Rename QA Playtest 0107') as HTMLInputElement;
}

let promptSpy: ReturnType<typeof vi.fn>;
let originalPrompt: typeof window.prompt;

beforeEach(() => {
  mocks.sessions = [
    { id: 's1', title: 'QA Playtest 0107', data: { level: 1, xp: 0, turns: [] } },
  ];
  mocks.update.mockClear();
  mocks.remove.mockClear();
  mocks.create.mockClear();
  // Assign rather than spyOn: jsdom's native prompt is a no-op stub, and
  // the discriminating assertion is that the cured code never calls it.
  originalPrompt = window.prompt;
  promptSpy = vi.fn(() => null);
  window.prompt = promptSpy as typeof window.prompt;
});

afterEach(() => {
  window.prompt = originalPrompt;
  vi.restoreAllMocks();
});

describe('game-002 — playtest session rename is a DOM inline editor, not a native prompt', () => {
  it('clicking Rename shows an inline input pre-filled with the session title and never calls window.prompt', () => {
    const view = renderLab();
    const input = openRename(view);
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('QA Playtest 0107');
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('typing a new name + Save calls update once with the new title and the list shows it', async () => {
    const view = renderLab();
    const input = openRename(view);
    fireEvent.change(input, { target: { value: 'QA Playtest 0107B' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith('s1', { title: 'QA Playtest 0107B' });
    // Save is async (await update, then close) — wait for the re-render.
    expect(await view.findByText('QA Playtest 0107B · Lv 1')).toBeInTheDocument();
    expect(view.queryByLabelText(/Rename QA Playtest/)).toBeNull();
  });

  it('blank Save is a cancellation said in words: update not called, editor closes, title unchanged', () => {
    const view = renderLab();
    const input = openRename(view);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(view.getByText('Rename cancelled — a session name cannot be blank.')).toBeInTheDocument();
    expect(view.queryByLabelText(/Rename QA Playtest/)).toBeNull();
    expect(view.getByText('QA Playtest 0107 · Lv 1')).toBeInTheDocument();
  });

  it('Cancel closes the editor with the title unchanged and update not called', () => {
    const view = renderLab();
    const input = openRename(view);
    fireEvent.change(input, { target: { value: 'Changed' } });
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(view.queryByLabelText(/Rename QA Playtest/)).toBeNull();
    expect(view.getByText('QA Playtest 0107 · Lv 1')).toBeInTheDocument();
  });

  it('Escape closes the editor with the title unchanged and update not called', () => {
    const view = renderLab();
    const input = openRename(view);
    fireEvent.change(input, { target: { value: 'Changed' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(view.queryByLabelText(/Rename QA Playtest/)).toBeNull();
    expect(view.getByText('QA Playtest 0107 · Lv 1')).toBeInTheDocument();
  });

  it('double-clicking the session heading opens the same inline editor', () => {
    const view = renderLab();
    fireEvent.click(view.getByRole('button', { name: 'QA Playtest 0107 · Lv 1' }));
    fireEvent.doubleClick(view.getByRole('heading', { name: 'QA Playtest 0107' }));
    const input = view.getByLabelText('Rename QA Playtest 0107') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('QA Playtest 0107');
  });

  it('Delete still works as the two-step confirm: arms, Cancel disarms, Confirm removes', () => {
    const view = renderLab();
    fireEvent.click(view.getByRole('button', { name: 'Delete QA Playtest 0107' }));
    expect(view.getByRole('button', { name: 'Confirm delete QA Playtest 0107' })).toBeInTheDocument();
    expect(view.getByText('Confirm delete?')).toBeInTheDocument();
    // GameDesignLab passes no cancelAriaLabel, so the cancel control
    // keeps StickyDeleteConfirm's default accessible name 'Cancel delete'.
    fireEvent.click(view.getByRole('button', { name: 'Cancel delete' }));
    expect(view.queryByText('Confirm delete?')).toBeNull();
    expect(view.getByRole('button', { name: 'Delete QA Playtest 0107' })).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'Delete QA Playtest 0107' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm delete QA Playtest 0107' }));
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledWith('s1');
  });
});
