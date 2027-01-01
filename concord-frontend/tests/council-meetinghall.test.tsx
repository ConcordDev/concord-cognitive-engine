/// <reference types="@testing-library/jest-dom/vitest" />
// Council The Meeting Hall v2 (approved look 2026-12-22 09:03 ET).
// Rooms once, no running tally, ballot recorded choice never shown,
// closed stacks revealed, no invented districts/names.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { within as withinQ, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { MeetingHall } from '@/components/council/MeetingHall';

const OPEN = {
  id: 'prop1', title: 'Fund the hall roof TEST', description: 'Replace shingles TEST',
  type: 'budget', status: 'voting', authorName: 'Ana TEST', votingMethod: 'simple_majority',
  votingDeadline: null, discussion: [], tags: [], isAuthor: false, hasVoted: false,
  votesCast: 1, eligible: 4, quorumRequired: 3, quorumMet: false, tally: null, resultsRevealed: false,
};
const CLOSED = {
  ...OPEN, id: 'prop2', title: 'Extend opening hours TEST', status: 'decided',
  votesCast: 4, quorumMet: true, tally: { for: 3, against: 1, abstain: 0 }, resultsRevealed: true,
};
const BOARD = {
  viewer: { signedIn: true, isMember: true },
  members: [{ name: 'Ana TEST', role: 'member', joinedAt: '2026-12-24T00:00:00.000Z', isMe: true }],
  proposals: [OPEN, CLOSED], meetings: [], actions: [], decisions: [], audit: [],
  counts: { members: 4, proposals: 2, openPolls: 1, closedPolls: 1, meetings: 0, openActions: 0, decisions: 0 },
  rules: ['Ballots are secret: no running tally while a poll is open.'],
  note: 'Aggregates only: member records carry no district field.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (...args: unknown[]) => {
    const action = args[1] as string;
    if (action === 'hall-board') return { data: { ok: true, result: BOARD } };
    if (action === 'hall-vote') return { data: { ok: true, result: {
      receipt: { proposalId: 'prop1', ballotsCast: 2, eligible: 4, quorumRequired: 3, quorumMet: false, recordedAt: '2026-12-24T12:00:00.000Z' },
      board: { ...BOARD, proposals: [{ ...OPEN, hasVoted: true, votesCast: 2 }, CLOSED] },
      note: 'Ballot recorded — your choice is never shown.',
    } } };
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

describe('council meeting hall', () => {
  it('rooms once, quorum aggregate, no running tally, no districts', async () => {
    render(<MeetingHall />);
    await screen.findByRole('heading', { name: 'Your ballot' });
    expect(screen.getAllByText('Fund the hall roof TEST').length).toBeGreaterThan(0);
    for (const tab of ['Proposals', 'Polls', 'Minutes', 'Members', 'Bylaws']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/Quorum not yet reached/)).toBeTruthy();
    expect(screen.getAllByText(/no running tally/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/North district|Amara|1,284|Proposal 12/);
  });

  it('cast ballot: slip recorded, choice cleared and never shown', async () => {
    render(<MeetingHall />);
    await screen.findByRole('heading', { name: 'Your ballot' });
    expect(screen.getAllByText('Fund the hall roof TEST').length).toBeGreaterThan(0);
    // Before casting, copy must not claim a ballot is recorded.
    expect(screen.getByText(/Your choice is sealed/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Ballot recorded/);
    fireEvent.click(screen.getByRole('radio', { name: 'Support' }));
    fireEvent.click(screen.getByRole('button', { name: /Cast your ballot/ }));
    await screen.findAllByText(/Ballot recorded — your choice is never shown/);
    expect(screen.queryByRole('radio', { name: 'Support' })).toBeNull();
    expect(screen.getAllByText(/2 of 4/).length).toBeGreaterThan(0);
  });

  it('ranked-choice poll offers no wrong ballot and no simple-majority close', async () => {
    const ranked = { ...OPEN, votingMethod: 'ranked_choice', isAuthor: true };
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { ...BOARD, proposals: [ranked] } } }));
    render(<MeetingHall />);
    await screen.findByRole('heading', { name: 'Your ballot' });
    expect(screen.getByText(/ranked choice poll/)).toBeTruthy();
    expect(screen.getByText(/tabulator is not surfaced/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Support' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Close poll/ })).toBeNull();
  });

  it('closed poll stacks revealed in Polls room', async () => {
    render(<MeetingHall />);
    fireEvent.click(await screen.findByRole('button', { name: 'Polls' }));
    expect(await screen.findByText(/Closed · settled \(1\)/)).toBeTruthy();
    expect(screen.getByText(/3 for \(75%\) · 1 against \(25%\)/)).toBeTruthy();
  });
});

describe('council meeting hall hardening (lens 21)', () => {
  it('a hall that will not open says so with a working Retry', async () => {
    let fail = true;
    lensRun.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === 'hall-board') return fail ? { data: { ok: false, error: 'hall store offline' } } : { data: { ok: true, result: BOARD } };
      return { data: { ok: true, result: {} } };
    });
    render(<MeetingHall />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The hall could not be opened just now.');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Your ballot' })).toBeTruthy();
  });
  it('a meeting action goes to Productivity as a from-council to-do due on its date', async () => {
    const withAction = { ...BOARD, actions: [{ id: 'act1', description: 'Get roof quotes TEST', owner: 'Ana TEST', dueDate: '2027-01-15', status: 'open' }], counts: { ...BOARD.counts, openActions: 1 } };
    lensRun.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === 'hall-board') return { data: { ok: true, result: withAction } };
      if ((args[0] as any)?.domain === 'productivity') return { data: { ok: true, result: { task: { id: 't1' } } } };
      return { data: { ok: true, result: {} } };
    });
    render(<MeetingHall />);
    fireEvent.click(await screen.findByRole('button', { name: 'Minutes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add to my to-dos' }));
    expect(await screen.findByText('“Get roof quotes TEST” is in your Productivity to-dos, due 2027-01-15.')).toBeTruthy();
    expect(lensRun).toHaveBeenCalledWith({ domain: 'productivity', action: 'task-add', inlineError: true,
      input: { content: 'Get roof quotes TEST', dueDate: '2027-01-15', labels: ['from-council'] } });
  });
  it('raw error codes are humanised inline, never shown raw', async () => {
    lensRun.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === 'hall-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'invalid_input' } };
    });
    render(<MeetingHall />);
    await screen.findByRole('heading', { name: 'Your ballot' });
    fireEvent.change(screen.getByLabelText('Proposal title'), { target: { value: 'X TEST' } });
    fireEvent.click(screen.getByRole('button', { name: /File private draft/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/invalid_input/);
    expect(alert.textContent).toMatch(/check|words|list/i);
  });
  it('quorum threshold starts at 1 and non-members get join copy, not a refusing meeting form', async () => {
    const guest = { ...BOARD, viewer: { signedIn: true, isMember: false } };
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: guest } }));
    render(<MeetingHall />);
    fireEvent.click(await screen.findByRole('button', { name: 'Minutes' }));
    expect(await screen.findByText(/Join the council to schedule a meeting/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Schedule meeting/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText('Quorum threshold').getAttribute('min')).toBe('1');
  });
  it('a non-member sees one Join action where the proposal form would be, not a disabled form', async () => {
    const guest = { ...BOARD, viewer: { signedIn: true, isMember: false } };
    lensRun.mockImplementation(async (spec: { action?: string } | string, action?: string) => {
      const a = typeof spec === 'string' ? action : spec.action;
      if (a === 'member-join') return { data: { ok: true, result: { total: 2 } } };
      return { data: { ok: true, result: guest } };
    });
    render(<MeetingHall />);
    const box = await screen.findByRole('region', { name: 'File a proposal' });
    expect(screen.queryByLabelText('Proposal title')).toBeNull();
    fireEvent.click(withinQ(box).getByRole('button', { name: 'Join council' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => (typeof c[0] === 'string' ? c[1] : c[0]?.action) === 'member-join')).toBe(true));
  });
  it('dirty proposal form guards navigation', async () => {
    render(<MeetingHall />);
    await screen.findByRole('heading', { name: 'Your ballot' });
    fireEvent.change(screen.getByLabelText('Proposal title'), { target: { value: 'Unsaved TEST' } });
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
