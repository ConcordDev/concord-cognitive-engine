/** The conversation and the back of a board card: each control asks for what it says it does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: vi.fn(), get: async () => ({ data: {} }) } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
const live = vi.hoisted(() => ({ poll: null as null | (() => Promise<void>) }));
vi.mock('@/hooks/useSmartPolling', () => ({ useSmartPolling: (f: () => Promise<void>) => { live.poll = f; } }));

import { CardBack } from '@/components/board/wall/CardBack';
import { MessageStream } from '@/components/message/MessageStream';

const call = (a: unknown[]) => (typeof a[0] === 'string' ? { action: a[1] as string, input: a[2] as Record<string, unknown> } : (a[0] as { action: string; input: Record<string, unknown> }));
const sent = (action: string) => lensRun.mock.calls.map(call).filter((c) => c.action === action).map((c) => c.input);
const refused: Record<string, string> = {};
function serve(answers: Record<string, unknown>) {
  lensRun.mockImplementation(async (...a: unknown[]) => { const { action } = call(a); return { data: refused[action] ? { ok: false, error: refused[action] } : { ok: true, result: answers[action] ?? {} } }; });
}
const press = (name: string | RegExp, i = 0) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[i]); });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); for (const k of Object.keys(refused)) delete refused[k]; });
afterEach(() => { cleanup(); lensRun.mockReset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a conversation', () => {
  const at = '2026-12-01T10:00:00Z';
  const messages = [
    { id: 'm1', channelId: 'c1', senderId: 'u2', senderName: 'Dana', body: 'can you check @me', ts: at, edited: false, threadCount: 2 },
    { id: 'm2', channelId: 'c1', senderId: 'me', senderName: 'Me', body: 'on it', ts: at, edited: true, threadCount: 0 },
  ];
  const open = async () => {
    serve({ 'messages-list': { messages }, 'ai-smart-reply': { suggestions: ['Thanks!'] }, 'ai-summarize-channel': { summary: 'Dana asked for a check.', source: 'model', messageCount: 2 },
      'ai-action-items': { actionItems: [{ id: 'a1', text: 'Check it', owner: 'me', due: 'Friday' }] }, 'voice-list': { voices: [{ messageId: 'm2', durationMs: 2500 }] },
      'channel-live-state': { typing: ['Dana'], newMessages: [{ ...messages[0], id: 'm3', body: 'any news?' }], latestTs: at } });
    const onOpenThread = vi.fn();
    render(<MessageStream channel={{ id: 'c1', name: 'general', kind: 'channel' }} onOpenThread={onOpenThread} />);
    // Not the text "on it": the Action items button matches that before anything loads.
    await screen.findByRole('button', { name: 'Edit message' });
    return onOpenThread;
  };

  it('sends, suggests, and shows what arrives live', async () => {
    await open();
    expect(sent('messages-mark-read')).toEqual([{ channelId: 'c1' }]);
    await press('Thanks!');
    await press('Send');
    await waitFor(() => expect(sent('messages-send')[0]).toMatchObject({ channelId: 'c1', body: 'Thanks!', attachments: [] }));
    await act(async () => { await live.poll!(); });
    expect(screen.getByText(/any news/)).toBeTruthy();
  });

  it('edits, deletes, pins, saves, reports and opens the thread of the right message', async () => {
    vi.stubGlobal('confirm', () => true);
    const alert = vi.fn(); vi.stubGlobal('alert', alert);
    const onOpenThread = await open();
    await press('Edit message');
    fireEvent.change(screen.getByDisplayValue('on it'), { target: { value: 'done' } });
    await press('Save');
    expect(sent('messages-edit')).toEqual([{ channelId: 'c1', id: 'm2', body: 'done' }]);
    await press('Delete message');
    expect(sent('messages-delete')).toEqual([{ channelId: 'c1', id: 'm2' }]);
    await press('Pin to channel');
    expect(sent('pin-message')).toEqual([{ channelId: 'c1', messageId: 'm1' }]);
    await press('Save message');
    expect(sent('save-message')[0]).toMatchObject({ messageId: 'm1', sender: 'Dana' });
    await press('Report this message');
    expect(sent('message-report')[0]).toMatchObject({ messageId: 'm1' });
    refused['message-report'] = 'no';
    await press('Report this message');
    expect(alert.mock.calls.map(([m]) => m)).toEqual(['Saved.', 'Thanks. Your report was sent to the moderators.', 'That did not send. Try again.']);
    await press('2 replies');
    expect(onOpenThread).toHaveBeenCalledWith('m1');
  });

  it('snoozes for the time picked, and shows a refusal', async () => {
    await open();
    for (const name of ['In 1 hour', 'Tomorrow, 9am', 'Next week']) {
      await press('Snooze message');
      await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name })); });
    }
    const hours = sent('snooze').map((s) => (new Date(String(s.until)).getTime() - Date.now()) / 3_600_000);
    expect(hours[0]).toBeCloseTo(1, 1); expect(hours[2]).toBeCloseTo(168, 1);
    expect(new Date(String(sent('snooze')[1].until)).getHours()).toBe(9);
    refused.snooze = 'That time has passed.';
    await press('Snooze message');
    type('Snooze until', '2026-01-01T09:00');
    await press('Set');
    expect(screen.getByText('That time has passed.')).toBeTruthy();
  });

  it('summarizes, lists action items and schedules a message', async () => {
    await open();
    await press('Summarize');
    expect(screen.getByText('Dana asked for a check.')).toBeTruthy();
    await press('Close summary');
    await press('Action items');
    expect(screen.getByText('Check it — @me (due Friday)')).toBeTruthy();
    expect(sent('ai-action-items')[0].text).toBe('Dana: can you check @me\nMe: on it');
    await press('Close action items');
    await press('Thanks!');
    await press('Schedule send');
    type('Schedule send time', '2027-01-02T09:00');
    refused['schedule-send'] = 'send_time_too_far';
    await press('Schedule');
    expect(screen.getByRole('alert').textContent).toBe('send time too far');
    delete refused['schedule-send'];
    await press('Schedule');
    expect(sent('schedule-send')[1]).toEqual({ channelId: 'c1', body: 'Thanks!', sendAt: new Date('2027-01-02T09:00').toISOString() });
    expect(screen.getByRole('status').textContent).toMatch(/^Scheduled for/);
  });

  it('asks for a conversation when none is picked', () => {
    serve({});
    render(<MessageStream channel={null} onOpenThread={() => {}} />);
    expect(screen.getByText('Pick a conversation')).toBeTruthy();
  });
});

describe('the back of a card', () => {
  const card = { id: 'k1', columnId: 'c1', title: 'Paint', description: 'two coats', labels: ['home'], dueDate: null, assignee: null, checklist: [{ id: 'i1', text: 'Tape', done: false }], position: 0, createdAt: '2026-11-01',
    comments: [{ id: 'q1', author: 'u2', authorName: 'Dana', text: 'Blue?', at: '2026-11-02T00:00:00Z' }], attachments: [{ id: 'a1', url: 'https://x.test/p', name: 'paint', kind: 'link' }, { id: 'a2', url: '/api/media/m/stream', name: 'plan.pdf', kind: 'file' }], activity: [] };
  const board = { id: 'b1', name: 'House', columns: [{ id: 'c1', name: 'To Do' }], cards: [], labelDefs: [{ id: 'l1', name: 'home', color: 'red' }, { id: 'l2', name: 'urgent', color: 'red' }], automations: [], templates: [], ownerId: 'me', createdAt: '2026-11-01' };
  const open = async (role: 'owner' | 'viewer' = 'owner') => {
    serve({ 'card-detail': { card }, 'card-checklist-toggle': { automationsApplied: ['move'], checklistComplete: true } });
    const p = { onClose: vi.fn(), onChanged: vi.fn(), onToast: vi.fn() };
    render(<CardBack board={board as never} cardId="k1" role={role} members={[{ userId: 'u2', name: 'Dana', role: 'editor' }] as never} me="me" {...p} />);
    await screen.findByText('Blue?');
    return p;
  };

  it('saves every edit to this card', async () => {
    const p = await open();
    type('Card title', 'Paint hall'); await act(async () => { fireEvent.blur(screen.getByLabelText('Card title')); });
    type('Notes', 'three coats'); await act(async () => { fireEvent.blur(screen.getByLabelText('Notes')); });
    await act(async () => { type('Due date', '2026-12-30'); });
    await act(async () => { type('Assignee', 'u2'); });
    await act(async () => { type('Add a label', 'urgent'); });
    await press('Remove label home');
    type('New checklist item', 'Sand'); await press('Add checklist item');
    expect(sent('card-update').map(({ boardId: _b, cardId: _c, ...rest }) => rest)).toEqual([
      { title: 'Paint hall' }, { description: 'three coats' }, { dueDate: '2026-12-30' }, { assignee: 'u2' }, { labels: ['home', 'urgent'] }, { labels: [] }, { addChecklistItem: 'Sand' }]);
    expect(sent('card-update').every((c) => c.boardId === 'b1' && c.cardId === 'k1')).toBe(true);
    await act(async () => { fireEvent.click(screen.getByLabelText('Tape')); });
    expect(p.onToast).toHaveBeenLastCalledWith("Checklist done: the board's automation ran.");
    type('Write a comment', 'Green'); await press('Post comment');
    expect(sent('card-comment-add')[0]).toMatchObject({ text: 'Green' });
  });

  it('refuses a link that is not a web address, and removes the right attachment', async () => {
    const p = await open();
    type('Add a link', 'javascript:x'); await press('Attach');
    expect(sent('card-attachment-add')).toEqual([]);
    expect(p.onToast).toHaveBeenLastCalledWith('A link starts with http:// or https://');
    type('Add a link', 'https://y.test/z'); await press('Attach');
    expect(sent('card-attachment-add')[0]).toMatchObject({ url: 'https://y.test/z', name: 'y.test/z' });
    await press('Remove link'); await press('Remove file');
    expect(sent('card-attachment-delete').map((c) => c.attachmentId)).toEqual(['a1', 'a2']);
  });

  it('deletes only after asking, and closes', async () => {
    const p = await open();
    await press('Save as template'); await press('Delete'); await press('Keep');
    expect(sent('card-delete')).toEqual([]);
    refused['card-archive'] = 'You cannot archive this.';
    await press('Archive');
    expect(p.onToast).toHaveBeenLastCalledWith('You cannot archive this.');
    expect(p.onClose).not.toHaveBeenCalled();
    await press('Delete'); await press('Delete');
    expect(sent('card-delete')).toHaveLength(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('a viewer reads the card and can still close it', async () => {
    const p = await open('viewer');
    expect(screen.getByText('two coats')).toBeTruthy();
    expect(screen.queryByLabelText('Upload a file')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalled();
  });
});
