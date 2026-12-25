/**
 * Who can open a document, as its owner sees and changes it. Documents used
 * to be open to everyone on Concord while this tab said "No per-user grants",
 * and there was no way to take someone off again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/realtime/socket', () => ({ subscribe: () => () => {}, getSocket: () => null, emit: vi.fn() }));

import { CollabDocWorkspace } from '@/components/collab/CollabDocWorkspace';

let access: { defaultTier: string; isOwner: boolean; entries: Array<{ userId?: string; displayName: string; tier: string }>; myTier: string };
let refusal: string | null;
let may: 'view' | 'comment' | 'edit';
const changes = () => lensRunMock.mock.calls.filter((c) => c[1] === 'setPermission').map((c) => c[2]);

beforeEach(() => {
  access = { defaultTier: 'none', isOwner: true, entries: [], myTier: 'edit' };
  refusal = null;
  may = 'edit';
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_d: string, action: string) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
    if (action === 'docList') return ok({ documents: [{ id: 'd1', title: 'Will', kind: 'doc', isOwner: true, tier: 'edit', length: 0, online: 0, updatedAt: '2026-12-25T00:00:00Z' }] });
    if (action === 'docState') return ok({ id: 'd1', title: 'Will', kind: 'doc', text: '', lamport: 0, isOwner: true, tier: may, canEdit: may === 'edit', canComment: may !== 'view', presence: [] });
    if (action === 'docSync') return ok({ ops: [], lamport: 0, text: '', presence: [] });
    if (action === 'cursorUpdate') return ok({ presence: [] });
    if (action === 'getPermissions') return ok(access);
    if (action === 'setPermission') return refusal ? Promise.resolve({ data: { ok: false, error: refusal } }) : ok({});
    if (action === 'listComments') return ok({ threads: [{ threadId: 't1', elementId: 'intro', anchor: null, resolved: false, commentCount: 1, updatedAt: 1,
      comments: [{ id: 'c1', threadId: 't1', parentId: null, authorName: 'Bo', text: 'ask @ana first', mentions: ['ana'], resolved: false, createdAt: 1 }] }] });
    if (action === 'addComment') return ok({ comment: { id: 'c2', mentions: [] } });
    if (action === 'resolveThread') return ok({ resolved: true });
    if (action === 'docHistory') return ok({ snapshots: [{ id: 's1', label: 'First draft', authorName: 'Ana', createdAt: 1, chars: 12, preview: 'Dear all' }] });
    if (action === 'docCrdtSnapshotList') return ok({ snapshots: [{ id: 'x1', seq: 1, label: 'Exact copy', bytes: 40, authorName: 'Ana', createdAt: 1, preview: '' }] });
    if (action === 'docSnapshot' || action === 'docCrdtSnapshot') return ok({ label: 'v2' });
    if (action === 'docRestore') return ok({ restoredTo: 'First draft', text: 'Dear all', lamport: 3 });
    if (action === 'docCrdtRestore') return ok({ restoredTo: 'Exact copy', bytes: 40 });
    if (action === 'notifications') return ok({ notifications: [], unread: 0 });
    return ok({});
  });
});
afterEach(() => cleanup());

const sent = (action: string) => lensRunMock.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
async function openTab(name: RegExp | string) {
  render(<CollabDocWorkspace />);
  fireEvent.click(await screen.findByText('Will'));
  fireEvent.click(await screen.findByText(name));
}
async function openAccessTab() {
  await openTab(/^access$/i);
  return screen.findByTestId('doc-audience');
}

describe('who can open this document', () => {
  it('says plainly that a new document is the owner\'s alone, and what opening it up means', async () => {
    expect((await openAccessTab()).textContent).toBe('Only the owner can open this document.');
    access = { ...access, defaultTier: 'view' };
    fireEvent.click(screen.getByRole('button', { name: 'Everyone can view' }));
    await waitFor(() => expect(screen.getByTestId('doc-audience').textContent).toBe('Everyone on Concord can find this document and view it.'));
    fireEvent.click(screen.getByRole('button', { name: 'Only people I add' }));
    await waitFor(() => expect(changes()).toEqual([
      { docId: 'd1', isDefault: true, tier: 'view' }, { docId: 'd1', isDefault: true, tier: 'none' },
    ]));
  });

  it('adds someone by username, shows a refusal in the server\'s words, and removes them again', async () => {
    await openAccessTab();
    const box = screen.getByLabelText('Username to add') as HTMLInputElement;
    refusal = 'No account is called "zed".';
    fireEvent.change(box, { target: { value: 'zed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(refusal)).toBeTruthy();
    expect(box.value).toBe('zed');

    refusal = null;
    access = { ...access, entries: [{ userId: 'u2', displayName: 'Bo', tier: 'view' }] };
    fireEvent.change(box, { target: { value: 'bo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Bo' }));
    await waitFor(() => expect(changes().at(-1)).toEqual({ docId: 'd1', userId: 'u2', tier: 'none' }));
  });

  it('someone who isn\'t the owner sees who can open it but gets no controls', async () => {
    access = { ...access, isOwner: false };
    await openAccessTab();
    expect(screen.queryByLabelText('Username to add')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Only people I add' })).toBeNull();
  });
});

describe('what each level of access allows', () => {
  it('someone who can comment posts, replies and resolves, but can\'t save or restore a version', async () => {
    may = 'comment';
    await openTab(/^comments$/i);
    expect(await screen.findByText('@ana')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: 'looks right' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(sent('addComment')).toEqual([{ docId: 'd1', text: 'looks right' }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    fireEvent.change(screen.getByPlaceholderText('Reply…'), { target: { value: 'done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sent('addComment')[1]).toEqual({ docId: 'd1', parentId: 'c1', text: 'done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(sent('resolveThread')).toEqual([{ docId: 'd1', threadId: 't1', reopen: false }]));

    fireEvent.click(screen.getByText('Versions'));
    expect((await screen.findAllByText('First draft')).length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'Save version' }) as HTMLButtonElement).disabled).toBe(true);
    for (const b of screen.getAllByRole('button', { name: 'Restore' })) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it('someone who can only view can\'t comment', async () => {
    may = 'view';
    await openTab(/^comments$/i);
    expect((await screen.findByPlaceholderText('Comment tier required') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });

  it('someone who can edit saves and restores versions of both kinds', async () => {
    await openTab('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Save version' }));
    expect(await screen.findByText('Saved "v2".')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save full snapshot' }));
    await waitFor(() => expect(sent('docCrdtSnapshot')).toHaveLength(1));
    const [text, exact] = screen.getAllByRole('button', { name: 'Restore' });
    fireEvent.click(text);
    expect(await screen.findByText('Restored to "First draft".')).toBeTruthy();
    fireEvent.click(exact);
    await waitFor(() => expect(sent('docCrdtRestore')).toEqual([{ docId: 'd1', snapshotId: 'x1' }]));
  });
});
