/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import GlassWall, { strokeElement } from '@/components/whiteboard/GlassWall';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const boardView = {
  id: 'board1', title: 'Onboarding ideas', scope: 'own', elementCount: 3, stickyCount: 2,
  sketchCount: 2, cleanCount: 1, versionCount: 1, openComments: 1, totalVotes: 1,
  participantCount: 1, createdAt: '2026-12-24', updatedAt: '2026-12-24', deletedAt: null,
};
const board = {
  boards: [boardView], trash: [], sharedBoards: [], sharedWithMe: [],
  templates: [{ id: 'retro', name: 'Sprint retrospective', elementCount: 3, labels: ['Start', 'Stop', 'Continue'] }],
  aggregate: { boards: 1, trash: 0, sharedBoards: 1, sharedWithMe: 1, elements: 3, stickies: 2, openComments: 1, votes: 1, sharedElements: 4, sharedVotes: 2, sharedWithMeElements: 5, sharedWithMeVotes: 1, basis: 'Headline counts are your live boards only; shared boards listed apart.' },
  note: 'Dots appear only when a vote is recorded. Edits save on their own a few seconds after you stop.',
};
const detail = {
  board: {
    ...boardView, level: 'owner',
    elements: [
      { id: 's1', kind: 'sticky', lane: 'sketch', text: 'Guided first board', x: 40, y: 40, w: 200, h: 110, color: 'yellow' },
      { id: 's2', kind: 'sticky', lane: 'sketch', text: 'Buddy check-in', x: 270, y: 40, w: 200, h: 110, color: 'blue' },
      { id: 'f1', kind: 'shape', lane: 'clean', text: 'New person joins', x: 660, y: 40, w: 200, h: 110, color: 'white' },
    ],
  },
  versions: [{ id: 'v1id', version: 'v1', label: 'Before vote', elementCount: 3, createdAt: '2026-12-24' }],
  comments: [{ id: 'c1', elementId: 's1', body: 'Check timing', resolved: false, createdAt: '2026-12-24', mine: true }],
  openComments: 1, resolvedComments: 0,
  tally: {
    options: [
      { elementId: 's1', text: 'Guided first board', votes: 1 },
      { elementId: 's2', text: 'Buddy check-in', votes: 0 },
    ],
    totalVotes: 1, winner: { elementId: 's1', text: 'Guided first board', votes: 1 },
    tied: [], participantCount: 1,
    basis: 'One vote per person; changing your vote moves it. 1 voted of 1 people who can open this board. Bars sum to 1.',
  },
  myVote: 's1', timer: null, presentCount: 1, grants: [], cardsReceipts: [],
  note: 'Current canvas is not a version until you save one.',
};

describe('Whiteboard Glass Wall', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockImplementation((spec: any) =>
      Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? detail : board } }));
  });

  it('pen: a stroke drawn on the glass becomes an unsaved ink element, and Save board sends it', async () => {
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements · 2 stickies/);
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
    expect(screen.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'teal ink' }));
    const glass = screen.getByLabelText(/Glass canvas — pen is on/);
    fireEvent.pointerDown(glass, { clientX: 30, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(glass, { clientX: 60, clientY: 70, pointerId: 1 });
    fireEvent.pointerMove(glass, { clientX: 90, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(glass, { clientX: 90, clientY: 60, pointerId: 1 });
    expect(await screen.findByRole('button', { name: 'Pen stroke, teal ink' })).toBeInTheDocument();
    expect(screen.getByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save board' }));
    await waitFor(() => expect(lensRunMock.mock.calls.some(([spec]: any[]) => spec?.action === 'glass-save')).toBe(true));
    const [save] = lensRunMock.mock.calls.find(([spec]: any[]) => spec?.action === 'glass-save');
    const ink = save.input.elements.find((e: any) => e.kind === 'ink');
    expect(ink).toMatchObject({ kind: 'ink', color: 'teal', text: '' });
    expect(ink.points.length).toBe(3);
  });

  it('restoring a version asks in place; only Restore runs it', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements · 2 stickies/);
    const restored = () => lensRunMock.mock.calls.some(([spec]: any[]) => spec?.action === 'glass-version-restore');
    fireEvent.click(screen.getByRole('button', { name: 'Restore v1' }));
    expect(screen.getByText(/Restore v1\? The current canvas is kept as Before restore\./)).toBeInTheDocument();
    expect(restored()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(restored()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Restore v1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restored()).toBe(true));
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('switching boards with unsaved edits asks in place; Keep editing keeps them', async () => {
    const board2 = { ...board, boards: [boardView, { ...boardView, id: 'board2', title: 'Second board' }] };
    lensRunMock.mockImplementation((spec: any) =>
      Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? detail : board2 } }));
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<GlassWall />);
    await screen.findByText(/All changes saved/);
    fireEvent.change(screen.getByLabelText('Board title'), { target: { value: 'Onboarding ideas, edited' } });
    fireEvent.change(screen.getByLabelText('Board'), { target: { value: 'board2' } });
    expect(screen.getByRole('alertdialog', { name: 'Unsaved edits' })).toHaveTextContent(/Switching boards would discard them/);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Board title')).toHaveValue('Onboarding ideas, edited');
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('saves the board on its own after a pause in editing', async () => {
    render(<GlassWall />);
    await screen.findByText(/All changes saved/);
    fireEvent.change(screen.getByLabelText('Board title'), { target: { value: 'Onboarding ideas, autosaved' } });
    await waitFor(() => {
      const save = lensRunMock.mock.calls.find(([spec]: any[]) => spec?.action === 'glass-save');
      expect(save?.[0]?.input).toMatchObject({ id: 'board1', title: 'Onboarding ideas, autosaved' });
    }, { timeout: 5000 });
    expect(screen.getByLabelText('Board title')).toHaveValue('Onboarding ideas, autosaved');
  });

  it('a trashed board can be deleted for good after a second press', async () => {
    const trashed = { ...boardView, id: 'board9', title: 'Old retro', deletedAt: '2026-12-30T10:00:00Z' };
    const withTrash = { ...board, trash: [trashed] };
    lensRunMock.mockImplementation((spec: any) => Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? detail : withTrash } }));
    render(<GlassWall />);
    await screen.findByText(/All changes saved/);
    fireEvent.click(screen.getByRole('button', { name: /^Boards/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Old retro for good' }));
    expect(lensRunMock.mock.calls.some(([spec]: any[]) => spec?.action === 'glass-purge')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(lensRunMock.mock.calls.find(([spec]: any[]) => spec?.action === 'glass-purge')?.[0].input).toEqual({ id: 'board9', confirmTitle: 'Old retro' }));
  });

  it('a tap with the pen draws nothing', async () => {
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements · 2 stickies/);
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
    const glass = screen.getByLabelText(/Glass canvas — pen is on/);
    fireEvent.pointerDown(glass, { clientX: 30, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(glass, { clientX: 30, clientY: 40, pointerId: 1 });
    expect(screen.queryByRole('button', { name: /Pen stroke/ })).toBeNull();
  });

  it('strokeElement boxes the stroke and keeps points inside the box', () => {
    const el = strokeElement([[700, 100], [760, 140], [820, 120]], 'coral', 'ink_t');
    expect(el).toMatchObject({ kind: 'ink', lane: 'clean', color: 'coral', x: 697, y: 97 });
    for (const [px, py] of el.points) {
      expect(px).toBeGreaterThanOrEqual(0); expect(py).toBeGreaterThanOrEqual(0);
      expect(px).toBeLessThanOrEqual(el.w); expect(py).toBeLessThanOrEqual(el.h);
    }
  });

  it('canvas: rooms once, sketch/clean lanes, winner circled from tally, explicit save', async () => {
    render(<GlassWall />);
    expect(await screen.findByText(/1 boards · 3 elements · 2 stickies/)).toBeInTheDocument();
    for (const room of ['Boards', 'Canvas', 'Workshop', 'Shared', 'Templates']) {
      expect(screen.getByRole('navigation', { name: 'Whiteboard rooms' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: room }).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getByText(/Dots appear only when a vote is recorded/)).toBeInTheDocument();
    expect(screen.getByText('Sketch → clean flow')).toBeInTheDocument();
    expect(screen.getAllByText(/Guided first board/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Winner · 1/)).toBeInTheDocument();
    expect(screen.getByText(/1 voted of 1 who can open this board/)).toBeInTheDocument();
    expect(screen.getByText(/Bars sum to 1/)).toBeInTheDocument();
    expect(screen.getByText(/All changes saved/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Words for the next element'), { target: { value: 'Checklist that builds itself' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sticky' }));
    expect(await screen.findByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save board' })).not.toBeDisabled();
  });

  it('workshop/shared/templates honesty', async () => {
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements/);
    fireEvent.click(screen.getByRole('button', { name: 'Workshop' }));
    expect(await screen.findByRole('button', { name: 'Vote for Buddy check-in' })).toBeInTheDocument();
    expect(screen.getByText(/not AI/)).toBeInTheDocument();
    expect(screen.getByText(/Cards follow a unique winner|leads with 1 of 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Shared' }));
    expect(await screen.findByText(/real grant, not a link/)).toBeInTheDocument();
    expect(screen.getByText(/Knowing a board id is not membership/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Templates' }));
    expect(await screen.findByText(/scaffold frames with labels only/)).toBeInTheDocument();
    expect(screen.getAllByText(/Sprint retrospective/).length).toBeGreaterThanOrEqual(1);
  });
});

describe('Whiteboard standing checks', () => {
  it('every call is an inlineError spec; dirty draft survives a comment reload', async () => {
    lensRunMock.mockImplementation((spec: any) => {
      if (spec?.action === 'glass-comment-add') return Promise.resolve({ data: { ok: true, result: { comment: { id: 'c2' }, note: 'Comment recorded.' } } });
      return Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? detail : board } });
    });
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements/);
    fireEvent.change(screen.getByLabelText('Words for the next element'), { target: { value: 'Unsaved keeper' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sticky' }));
    expect(await screen.findByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Check this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    expect(await screen.findByText(/Comment recorded/)).toBeInTheDocument();
    expect(screen.getAllByText(/Unsaved keeper/).length).toBeGreaterThanOrEqual(1);
    for (const call of lensRunMock.mock.calls) {
      expect(call[0]).toMatchObject({ domain: 'whiteboard', inlineError: true });
    }
  });
});

describe('Whiteboard AUDIT-1 pass 2', () => {
  it('aggregate basis, real minimap, footer links rendered', async () => {
    render(<GlassWall />);
    expect(await screen.findByText(/Headline counts are your live boards only/)).toBeInTheDocument();
    expect(screen.getByText(/Shared: 4 elements · 2 votes/)).toBeInTheDocument();
    expect(screen.getByText(/Shared with you: 5 elements · 1 votes/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Minimap of 3 elements/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cards in Projects' })).toHaveAttribute('href', '/lenses/projects');
    expect(screen.getByRole('link', { name: 'Session in Calendar' })).toHaveAttribute('href', '/lenses/calendar');
  });

  it('view-only grantee inputs are disabled, no unsavable dirty state', async () => {
    const viewDetail = JSON.parse(JSON.stringify(detail));
    viewDetail.board.level = 'view'; viewDetail.board.scope = 'granted';
    lensRunMock.mockImplementation((spec: any) =>
      Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? viewDetail : board } }));
    render(<GlassWall />);
    await screen.findByText(/1 boards · 3 elements/);
    expect(screen.getByLabelText('Board title')).toBeDisabled();
    expect(screen.getByLabelText('Words for the next element')).toBeDisabled();
    expect(screen.getByLabelText('Words')).toBeDisabled();
    expect(screen.getByLabelText('Comment')).toBeDisabled();
    expect(screen.getByLabelText('Version label')).toBeDisabled();
  });

  it('legacy element shown kept as-is with read-only editor note', async () => {
    const legacyDetail = JSON.parse(JSON.stringify(detail));
    legacyDetail.board.elements = [
      { id: 'st1', kind: 'shape', lane: 'sketch', text: '', x: 0, y: 0, w: 180, h: 110, color: 'yellow', legacy: true, legacyKind: 'stroke', points: [{ x: 1, y: 2 }] },
      ...legacyDetail.board.elements,
    ];
    legacyDetail.board.legacyCount = 1;
    lensRunMock.mockImplementation((spec: any) =>
      Promise.resolve({ data: { ok: true, result: spec?.action === 'glass-detail' ? legacyDetail : board } }));
    render(<GlassWall />);
    expect(await screen.findByText(/Legacy element — kept as-is/)).toBeInTheDocument();
    expect(screen.getByText(/preserved untouched through every save/)).toBeInTheDocument();
    expect(screen.getAllByText(/kept as-is from old canvas/).length).toBeGreaterThanOrEqual(1);
  });
});
