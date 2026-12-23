import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/viz/TimelineView', () => ({
  TimelineView: ({ events }: { events: { label: string }[] }) => <div data-testid="timeline">{events.map((e) => e.label).join(',')}</div>,
}));

import { SessionDetail } from '@/components/sessions/SessionDetail';

const session = {
  id: 's1', lensId: 'research', title: 'Bridge loads', status: 'open', currentStep: 'compare',
  stepCount: 1, createdAt: 1_700_000_000, updatedAt: 1_700_000_100, closedAt: null,
};
const events = [
  { id: 2, kind: 'advanced', fromStep: 'gather', toStep: 'compare', note: null, payload: null, createdAt: 1_700_000_100 },
  { id: 1, kind: 'started', fromStep: null, toStep: 'gather', note: 'first look', payload: null, createdAt: 1_700_000_000 },
];
let stored: typeof session;
let refuse: string | null;
const calls = (macro: string) => lensRun.mock.calls.filter((c) => c[1] === macro);

/** A small stand-in for the sessions store, so a change is only shown once it has been saved. */
beforeEach(() => {
  // jsdom has no native dialog methods.
  HTMLDialogElement.prototype.showModal = function show() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  stored = { ...session };
  refuse = null;
  lensRun.mockReset();
  lensRun.mockImplementation(async (_domain: string, macro: string, p: Record<string, string>) => {
    if (macro === 'get') return { data: { ok: true, result: { ok: true, session: { ...stored }, events } } };
    if (refuse) return { data: { ok: true, result: { ok: false, reason: refuse } } };
    if (macro === 'rename') stored.title = p.title;
    if (macro === 'pause') stored.status = 'paused';
    if (macro === 'resume') stored.status = 'open';
    if (macro === 'close') stored.status = p.outcome;
    return { data: { ok: true, result: { ok: true } } };
  });
});

const open = async () => {
  const onClose = vi.fn();
  const onMutated = vi.fn();
  render(<SessionDetail sessionId="s1" onClose={onClose} onMutated={onMutated} />);
  await screen.findByRole('heading', { name: 'Bridge loads' });
  return { onClose, onMutated };
};

describe('SessionDetail', () => {
  it('opens as a named dialog with the steps in the order they happened', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: 'Bridge loads' })).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('sessions', 'get', { sessionId: 's1', eventLimit: 200 });
    const crumb = screen.getByRole('heading', { name: /Progress breadcrumb/ }).parentElement!;
    expect(crumb).toHaveTextContent('1 transition');
    expect(crumb.textContent!.indexOf('gather')).toBeLessThan(crumb.textContent!.indexOf('compare'));
    const log = screen.getByRole('heading', { name: 'Event log · 2' }).parentElement!;
    expect(within(log).getAllByRole('listitem')[0]).toHaveTextContent('gather → compare');
    expect(within(log).getByText('first look')).toBeInTheDocument();
  });

  it('pauses, then offers resume, and tells the page that something changed', async () => {
    const { onMutated } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    await screen.findByRole('button', { name: 'Pause' });
    expect(onMutated).toHaveBeenCalledTimes(2);
  });

  it('saves a new name and a note, and ignores empty ones', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const name = screen.getByPlaceholderText('New session title');
    fireEvent.change(name, { target: { value: '   ' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(calls('rename')).toHaveLength(0);
    fireEvent.change(name, { target: { value: ' Truss loads ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', { name: 'Truss loads' });
    const note = screen.getByPlaceholderText(/Note something/);
    fireEvent.change(note, { target: { value: 'check the wind case' } });
    fireEvent.keyDown(note, { key: 'Enter' });
    await waitFor(() => expect(note).toHaveValue(''));
    expect(calls('annotate')[0][2]).toEqual({ sessionId: 's1', note: 'check the wind case' });
  });

  it('completing it takes the working buttons away', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Complete' })).not.toBeInTheDocument());
    expect(calls('close')[0][2]).toEqual({ sessionId: 's1', outcome: 'completed' });
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });

  it('shows a refusal, keeps the typed note and does not claim a change', async () => {
    const { onMutated } = await open();
    refuse = 'session_closed';
    const note = screen.getByPlaceholderText(/Note something/);
    fireEvent.change(note, { target: { value: 'keep me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('session_closed')).toBeInTheDocument();
    expect(note).toHaveValue('keep me');
    expect(onMutated).not.toHaveBeenCalled();
  });

  it('deletes only after the second press, then closes', async () => {
    const { onClose } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete session' }));
    expect(calls('remove')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete session' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls('remove')).toHaveLength(1);
  });

  it('says so when the session cannot be loaded', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { ok: false, reason: 'not_found' } } });
    render(<SessionDetail sessionId="gone" onClose={vi.fn()} onMutated={vi.fn()} />);
    expect(await screen.findByText('not_found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });
});
