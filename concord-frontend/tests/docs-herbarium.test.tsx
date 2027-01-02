/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import Herbarium from '@/components/docs/Herbarium';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const board = {
  spaces: [{ id: 'sp1', name: 'Field Notes', description: 'TEST space', pageCount: 1 }],
  pages: [{
    id: 'pg1', title: 'Soil survey', icon: '📄', parentId: null, spaceId: 'sp1',
    blockCount: 3, wordCount: 9, todoDone: 1, todoTotal: 2, openComments: 1,
    versionCount: 1, visibility: 'link', loanTag: 'Loaned by link — view only',
    inviteView: 1, inviteEdit: 1, createdAt: '2026-12-24', updatedAt: '2026-12-24',
  }],
  databases: [{
    id: 'db1', name: 'Specimens', rowCount: 1,
    columns: [
      { id: 'c1', name: 'Specimen', type: 'text', options: [] },
      { id: 'c2', name: 'Status', type: 'select', options: ['Catalogued', 'Pressed'] },
      { id: 'c3', name: 'Count', type: 'number', options: [] },
    ],
    rows: [{ id: 'r1', cells: { c1: 'Fern', c2: 'Pressed', c3: null } }],
  }],
  captures: [{ id: 'cap1', kind: 'webclip', title: 'Soil guide', body: 'Chalk soil', url: 'https://example.com/soil', status: 'inbox', filedPageId: null, createdAt: '2026-12-24' }],
  templates: [{ id: 'meeting-notes', name: 'Meeting notes', icon: '📝', description: 'Agenda', blockCount: 8 }],
  aggregate: {
    spaces: 1, pages: 1, unassignedPages: 0, databases: 1, databaseRows: 1,
    capturesInbox: 1, capturesFiled: 0, openTodos: 1, doneTodos: 1,
    openComments: 1, sharedPages: 1, basis: 'Counts from records.',
  },
  note: 'A version slip pastes only when you save a version and the server confirms the snapshot. A loan tag appears only from real share state. Edits save on their own a few seconds after you stop typing.',
};
const detail = {
  page: {
    id: 'pg1', title: 'Soil survey', icon: '📄', parentId: null, spaceId: 'sp1',
    createdAt: '2026-12-24', updatedAt: '2026-12-24',
    blocks: [
      { id: 'b1', type: 'paragraph', text: 'Shallow loam over chalk', checked: false, data: {} },
      { id: 'b2', type: 'todo', text: 'Press ferns', checked: true, data: {} },
      { id: 'b3', type: 'todo', text: 'Log moisture', checked: false, data: {} },
    ],
  },
  versions: [{ id: 'snap1', version: 'v1', label: 'Before rain', title: 'Soil survey', wordCount: 9, blockCount: 3, createdAt: '2026-12-24' }],
  comments: [{ id: 'cm1', kind: 'comment', text: 'Check this', suggestedText: '', resolved: false, createdAt: '2026-12-24', blockId: null }],
  openComments: 1,
  backlinks: [], outgoingLinks: [],
  share: {
    visibility: 'link', role: 'edit', shareUrl: '/shared/docs/testtoken',
    loanTag: 'Loaned by link — view only',
    invites: [
      { id: 'i1', invitee: 'Field team', role: 'view', accessGranted: false },
      { id: 'i2', invitee: 'Ada TEST', role: 'edit', accessGranted: false },
    ],
    inviteView: 1, inviteEdit: 1,
    note: 'Anyone with the link can read this page. The link is read-only.',
  },
  note: 'Current page is not a version until you save a version slip.',
};

describe('Docs Herbarium', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockImplementation((spec: any) =>
      Promise.resolve({ data: { ok: true, result: spec?.action === 'herb-page' ? detail : board } }));
  });

  it('pages spread: rooms once, cabinet counts, slip + loan tag from real state, explicit save', async () => {
    render(<Herbarium />);
    expect(await screen.findByText(/1 spaces · 1 pages · 1 databases \(1 rows\) · 1 captures in inbox/)).toBeInTheDocument();
    for (const room of ['Spaces', 'Pages', 'Databases', 'Captures', 'Shared']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}`) }).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getByText(/A version slip pastes only/)).toBeInTheDocument();
    expect(screen.getByText(/save on their own a few seconds/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('Soil survey')).toBeInTheDocument();
    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.getByText(/Before rain/)).toBeInTheDocument();
    expect(screen.getAllByText(/Loaned by link/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/list entries, not people with access/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save page' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Block 1 text'), { target: { value: 'Changed loam' } });
    expect(screen.getByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save page' })).not.toBeDisabled();
    expect(screen.getAllByText(/Specimens/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('— blank')).toBeInTheDocument();
  });

  it('saves the open page on its own after a pause in typing', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.change(screen.getByLabelText('Block 1 text'), { target: { value: 'Autosaved loam' } });
    await vi.waitFor(() => {
      const save = lensRunMock.mock.calls.find(([spec]: any[]) => spec?.action === 'herb-page-save');
      expect(save?.[0]?.input).toMatchObject({ id: 'pg1' });
    }, { timeout: 5000 });
    expect(screen.getByLabelText('Block 1 text')).toHaveValue('Autosaved loam');
  });

  it('databases typed table and captures/shared honesty', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.click(screen.getByRole('button', { name: 'Databases' }));
    expect(await screen.findByText(/blank numbers stay blank, never zero/)).toBeInTheDocument();
    expect(screen.getByLabelText('Status (select)')).toHaveClass('min-h-11');
    expect(screen.getByText('Fern')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Captures/ }));
    expect(await screen.findByText(/Captures inbox · 1/)).toBeInTheDocument();
    expect(screen.getByText(/file itself is not uploaded or stored in Docs/)).toBeInTheDocument();
    expect(screen.getByText(/web clip needs its source URL/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Shared' }));
    expect(await screen.findByText(/Loaned pages · 1/)).toBeInTheDocument();
    expect(screen.getByText(/There is no public write path/)).toBeInTheDocument();
    expect(screen.getByText(/invitees are not notified and gain no access/i)).toBeInTheDocument();
  });

  it('audit1 P1: dirty draft survives comment add; restore/accept disabled while dirty', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.change(screen.getByLabelText('Block 1 text'), { target: { value: 'Dirty draft wording' } });
    expect(screen.getByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Restore v1/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Check this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    // comment-add + board/detail reload complete (5 calls total)
    await vi.waitFor(() => expect(lensRunMock.mock.calls.length).toBeGreaterThanOrEqual(5));
    expect(screen.getByLabelText('Block 1 text')).toHaveValue('Dirty draft wording');
    expect(screen.getByText(/Unsaved edits. They save on their own/)).toBeInTheDocument();
  });

  it('audit1 P1: switching page while dirty asks first; declining keeps draft and page', async () => {
    const board2 = {
      ...board,
      pages: [...board.pages, {
        id: 'pg2', title: 'Second page', icon: '📄', parentId: null, spaceId: 'sp1',
        blockCount: 1, wordCount: 2, todoDone: 0, todoTotal: 0, openComments: 0,
        versionCount: 0, visibility: 'private', loanTag: null,
        inviteView: 0, inviteEdit: 0, createdAt: '2026-12-24', updatedAt: '2026-12-24',
      }],
    };
    const detail2 = {
      ...detail,
      page: { ...detail.page, id: 'pg2', title: 'Second page', blocks: [{ id: 'b9', type: 'paragraph', text: 'Second wording', checked: false, data: {} }] },
      versions: [], comments: [], openComments: 0,
    };
    lensRunMock.mockImplementation((spec: any) => Promise.resolve({
      data: { ok: true, result: spec?.action === 'herb-page' ? (spec.input.id === 'pg2' ? detail2 : detail) : board2 },
    }));
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.change(screen.getByLabelText('Block 1 text'), { target: { value: 'Dirty draft wording' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Second page/ })[0]);
    // Asks in place, not with a browser dialog; Keep editing keeps the draft and the page.
    const ask = screen.getByRole('alertdialog', { name: 'Unsaved edits' });
    expect(ask).toHaveTextContent(/Opening another page would discard them/);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByLabelText('Block 1 text')).toHaveValue('Dirty draft wording');
    expect(screen.getByDisplayValue('Soil survey')).toBeInTheDocument();
    // Discard edits goes on to the other page.
    fireEvent.click(screen.getAllByRole('button', { name: /Second page/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }));
    expect(await screen.findByDisplayValue('Second page')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('audit1 P3: first database labelled as cabinet table, not this page; link actions meet tap floor', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    expect(screen.getByText(/First database in cabinet/)).toBeInTheDocument();
    expect(screen.getByText(/not attached to this page/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Restore v1/ })).toHaveClass('min-h-10');
  });

  it('deleting a capture asks in place; only the second press deletes', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Docs rooms' })).getByRole('button', { name: /^Captures/ }));
    const called = () => lensRunMock.mock.calls.some(([spec]: any[]) => spec?.action === 'herb-capture-delete');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete capture' }));
    expect(screen.getByText('Delete this capture for good?')).toBeInTheDocument();
    expect(called()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(called()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete capture' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(called()).toBe(true));
  });

  it('an open checklist item can be sent to Productivity; done items cannot', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    const sends = screen.getAllByRole('button', { name: 'Send to Productivity' });
    expect(sends).toHaveLength(1); // "Press ferns" is done, so only "Log moisture" offers it
    fireEvent.click(sends[0]);
    await waitFor(() => expect(lensRunMock.mock.calls.some(([spec]: any[]) => spec?.domain === 'productivity')).toBe(true));
    const [spec] = lensRunMock.mock.calls.find(([c]: any[]) => c?.domain === 'productivity');
    expect(spec).toMatchObject({ action: 'task-add', inlineError: true, input: { content: 'Log moisture', labels: ['from-docs'] } });
    expect(await screen.findByText(/Sent to Productivity: “Log moisture”/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /In Productivity/ }).getAttribute('href')).toBe('/lenses/productivity');
  });

  it('a refused send to Productivity says so in words', async () => {
    lensRunMock.mockImplementation((spec: any) => Promise.resolve(spec?.domain === 'productivity'
      ? { data: { ok: false, error: 'handler_error' } }
      : { data: { ok: true, result: spec?.action === 'herb-page' ? detail : board } }));
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    fireEvent.click(screen.getByRole('button', { name: 'Send to Productivity' }));
    expect(await screen.findByText('Could not send that to Productivity. The page is unchanged.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /In Productivity/ })).toBeNull();
  });

  it('every call is an inlineError spec', async () => {
    render(<Herbarium />);
    await screen.findByText(/1 spaces · 1 pages/);
    expect(lensRunMock.mock.calls.length).toBeGreaterThan(0);
    for (const [spec] of lensRunMock.mock.calls) {
      expect(spec).toMatchObject({ domain: 'docs', inlineError: true });
      expect(typeof spec.action).toBe('string');
    }
  });
});
