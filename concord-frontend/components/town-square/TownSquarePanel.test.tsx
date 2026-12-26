/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a) }));
import { TownSquarePanel } from './TownSquarePanel';

// TEST fixtures: shapes copied from the server town projection.
const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const STORY = {
  id: 'run:r1', kind: 'picture', title: 'TEST harbour at dawn',
  byline: 'Made by Concord, by itself', citizenId: 'concord-resident',
  citizenLabel: 'Concord, by itself', at: NOW - 86_400_000,
  url: '/api/media/media-1/stream', mediaId: 'media-1',
  sourceTitle: 'TEST public source', sourceDtuId: 'dtu_source1',
};
const WORKED = {
  id: 'run:r2', kind: 'worked-example', title: 'TEST worked example',
  summary: 'TEST summary.', byline: 'Wren, a Concord citizen',
  citizenId: 'citizen-1', citizenLabel: 'Concord citizen',
  at: NOW - 2 * 86_400_000, dtuId: 'dtu_worked1',
};
const PETITION = {
  id: 'cp_1', topic: 'TEST mend the bridge', body: null, realmId: 'realm-1',
  realmName: 'TEST Realm', sessionId: 'cs_1', sessionStatus: 'open',
  waiting: false, resolution: null, petitioner: 'a Concord member',
  mine: false, submittedAt: NOW - 3_600_000,
  tally: { aye: 1, nay: 0, abstain: 0 }, ownVote: null,
};

let mode: 'active' | 'quiet' | 'down' = 'active';
let petitionPresses: Record<string, unknown>[] = [];
let votePresses: Record<string, unknown>[] = [];

beforeEach(() => {
  mode = 'active';
  petitionPresses = [];
  votePresses = [];
  lensCall.mockReset();
  lensCall.mockImplementation(async (_domain: string, action: string, input: Record<string, unknown>) => {
    if (action === 'week') {
      if (mode === 'down') return { ok: false, error: 'The paper could not be read.' };
      if (mode === 'quiet') {
        return { ok: true, result: {
          window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
          stories: [], total: 0, totalIsLowerBound: false, unavailable: 0, hasMore: false,
          decisions: [], decisionsTotal: 0, decisionsHasMore: false,
          tries: { total: 3, kept: 0, reasons: [{ words: 'the idea was not new', n: 3 }] },
          quiet: true,
          quietLine: 'It was a quiet week in town — nothing was made and no council decided anything.',
          triesLine: 'Concord tried 3 times this week; nothing was kept.',
          orderNote: 'Newest first. Nothing here is ranked or featured yet.',
        } };
      }
      return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [STORY, WORKED], total: 2, totalIsLowerBound: false, unavailable: 1, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 5, kept: 2, reasons: [] },
        quiet: false, quietLine: null,
        triesLine: 'Concord tried 5 times this week and kept 2.',
        orderNote: 'Newest first. Nothing here is ranked or featured yet.',
      } };
    }
    if (action === 'citizens') {
      return { ok: true, result: {
        citizens: [
          { id: 'concord-resident', name: 'Concord itself', label: 'Concord, by itself', madeCount: 2 },
          { id: 'citizen-1', name: 'Wren', label: 'Concord citizen', madeCount: 1 },
        ],
        total: 2, countBasis: 'finished tries recorded for each maker',
      } };
    }
    if (action === 'citizen') {
      return { ok: true, result: {
        citizen: { id: 'citizen-1', name: 'Wren', label: 'Concord citizen' },
        activity: [{ id: WORKED.id, type: 'made', at: WORKED.at, story: WORKED }],
        total: 1, hasMore: false, unavailable: 0,
      } };
    }
    if (action === 'council') {
      return { ok: true, result: { realms: [{ id: 'realm-1', name: 'TEST Realm' }], open: [PETITION], openTotal: 1 } };
    }
    if (action === 'my-petitions') {
      return { ok: true, result: { petitions: [], total: 0 } };
    }
    if (action === 'petition') {
      petitionPresses.push(input);
      return { ok: true, result: { petition: { ...PETITION, mine: true, petitioner: 'you' }, waiting: true, alreadyFiled: false } };
    }
    if (action === 'vote') {
      votePresses.push(input);
      return { ok: true, result: { vote: input.vote, tally: { aye: 2, nay: 0, abstain: 0 } } };
    }
    return { ok: false, error: `unexpected ${action}` };
  });
});
afterEach(() => cleanup());

describe('TownSquarePanel', () => {
  it('week shows stories with citizen labels, real links and unavailable count', async () => {
    render(<TownSquarePanel />);
    expect(await screen.findByText('TEST harbour at dawn')).toBeInTheDocument();
    expect(screen.getByText('Made by Concord, by itself')).toBeInTheDocument();
    expect(screen.getByText('Wren, a Concord citizen')).toBeInTheDocument();
    expect(screen.getByText(/Showing 2 of 2 made things/)).toBeInTheDocument();
    expect(screen.getByText(/1 more was made but is no longer available/)).toBeInTheDocument();
    expect(screen.getByText(/Concord tried 5 times/)).toBeInTheDocument();
    const img = screen.getByAltText('TEST harbour at dawn');
    expect(img.getAttribute('src')).toBe('/api/media/media-1/stream');
    expect(screen.getByText('Open the real thing').getAttribute('href')).toContain('/lenses/dtus?id=dtu_worked1');
  });

  it('quiet week says quiet with tries; a failed read never does', async () => {
    mode = 'quiet';
    const { unmount } = render(<TownSquarePanel />);
    expect(await screen.findByText(/It was a quiet week in town/)).toBeInTheDocument();
    expect(screen.getByText(/Concord tried 3 times this week; nothing was kept/)).toBeInTheDocument();
    expect(screen.getByText(/the idea was not new \(3\)/)).toBeInTheDocument();
    unmount();
    mode = 'down';
    render(<TownSquarePanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/);
    expect(screen.queryByText(/quiet week/i)).not.toBeInTheDocument();
  });

  it('citizen roll and page label citizens, never people', async () => {
    render(<TownSquarePanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Citizens' }));
    expect(await screen.findByText('Concord itself')).toBeInTheDocument();
    expect(screen.getByText('Concord citizen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Wren/ }));
    expect(await screen.findByText(/Showing 1 of 1, newest first/)).toBeInTheDocument();
    expect(screen.getByText('TEST worked example')).toBeInTheDocument();
  });

  it('petition press sends one idempotency key; vote press sends the vote', async () => {
    render(<TownSquarePanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Council' }));
    const topic = await screen.findByLabelText('Petition topic');
    fireEvent.change(topic, { target: { value: 'TEST mend the bridge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bring it to the council' }));
    await waitFor(() => expect(petitionPresses).toHaveLength(1));
    expect(petitionPresses[0].topic).toBe('TEST mend the bridge');
    expect(String(petitionPresses[0].idempotencyKey).length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByText(/Filed\. The council is not sitting yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aye' }));
    await waitFor(() => expect(votePresses).toHaveLength(1));
    expect(votePresses[0]).toMatchObject({ petitionId: 'cp_1', vote: 'aye' });
    expect(screen.getByText(/Brought by a Concord member/)).toBeInTheDocument();
  });
});

describe('TownSquarePanel pass 2', () => {
  it('unavailable-only week is not quiet; evidence story links to notebook', async () => {
    lensCall.mockImplementation(async (_d: string, action: string) => {
      if (action === 'week') return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [{ id: 'claim:1', kind: 'tested-idea', title: 'TEST evidence idea', verdict: 'Supported',
          byline: 'Tested by Concord, by itself', citizenId: null, citizenLabel: 'Concord, by itself',
          at: NOW - 86_400_000, dtuId: null, evidenceSha: 'b'.repeat(64), evidenceUrl: '/lenses/research?tab=notebook' }],
        total: 1, totalIsLowerBound: false, unavailable: 1, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 2, kept: 2, reasons: [] }, quiet: false, quietLine: null,
        weekLine: null, triesLine: 'Concord tried 2 times this week and kept 2.',
        orderNote: 'Newest first. Nothing here is ranked or featured yet.',
      } };
      return { ok: false, error: 'unexpected' };
    });
    render(<TownSquarePanel />);
    expect(await screen.findByText('TEST evidence idea')).toBeInTheDocument();
    expect(screen.getByText(/Open the notebook evidence/).getAttribute('href')).toBe('/lenses/research?tab=notebook');
    expect(screen.queryByText(/quiet week/i)).not.toBeInTheDocument();
  });

  it('show-more reaches citizens, council petitions past 20, mine and decisions', async () => {
    const pet = (i: number) => ({ ...PETITION, id: `cp_${i}`, topic: `TEST petition ${i}` });
    lensCall.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      const offset = Number(input.offset || 0);
      if (action === 'week') {
        const dOff = Number(input.decisionsOffset || 0);
        return { ok: true, result: {
          window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
          stories: [], total: 0, totalIsLowerBound: false, unavailable: 0, hasMore: false,
          decisions: dOff ? [pet(21)] : Array.from({ length: 20 }, (_, i) => pet(i + 1)),
          decisionsTotal: 21, decisionsHasMore: dOff === 0,
          tries: { total: 0, kept: 0, reasons: [] }, quiet: false, quietLine: null, weekLine: null,
          triesLine: 'Nothing was tried this week.', orderNote: 'Newest first.',
        } };
      }
      if (action === 'citizens') return { ok: true, result: {
        citizens: Array.from({ length: offset ? 5 : 20 }, (_, i) => ({
          id: `citizen-${offset + i}`, name: `TEST Citizen ${offset + i}`, label: 'Concord citizen', madeCount: 0,
        })),
        total: 25, hasMore: offset === 0, countBasis: 'finished tries',
      } };
      if (action === 'council') return { ok: true, result: {
        realms: [{ id: 'realm-1', name: 'TEST Realm' }], realmsTotal: 1,
        open: offset ? [pet(21)] : Array.from({ length: 20 }, (_, i) => pet(i + 1)),
        openTotal: 21, hasMore: offset === 0,
      } };
      if (action === 'my-petitions') return { ok: true, result: {
        petitions: offset ? [{ ...pet(21), topic: 'TEST my petition 21' }] : Array.from({ length: 20 }, (_, i) => ({ ...pet(i + 1), topic: `TEST my petition ${i + 1}` })),
        total: 21, hasMore: offset === 0,
      } };
      if (action === 'vote') { votePresses.push(input); return { ok: true, result: { vote: input.vote, tally: { aye: 1, nay: 0, abstain: 0 } } }; }
      return { ok: false, error: `unexpected ${action}` };
    });
    render(<TownSquarePanel />);
    // Decisions past 20.
    fireEvent.click(await screen.findByRole('button', { name: /Show more decisions/ }));
    expect(await screen.findByText('TEST petition 21')).toBeInTheDocument();
    // Citizens past 20.
    fireEvent.click(screen.getByRole('button', { name: 'Citizens' }));
    expect(await screen.findByText(/Showing 20 of 25/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Show more citizens/ }));
    expect(await screen.findByText('TEST Citizen 24')).toBeInTheDocument();
    // Council open past 20 is votable; mine past 20 reachable.
    fireEvent.click(screen.getByRole('button', { name: 'Council' }));
    expect((await screen.findAllByText(/Showing 20 of 21/)).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: /Show more petitions before the councils/ }));
    expect(await screen.findByText('TEST petition 21')).toBeInTheDocument();
    const voteButtons = screen.getAllByRole('button', { name: 'Aye' });
    fireEvent.click(voteButtons[voteButtons.length - 1]);
    await waitFor(() => expect(votePresses).toHaveLength(1));
    expect(votePresses[0]).toMatchObject({ petitionId: 'cp_21', vote: 'aye' });
    fireEvent.click(screen.getByRole('button', { name: /Show more of your petitions/ }));
    expect(await screen.findByText('TEST my petition 21')).toBeInTheDocument();
  });

  it('citizen page lower-bound and unavailable-empty said truthfully', async () => {
    lensCall.mockImplementation(async (_d: string, action: string) => {
      if (action === 'week') return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [WORKED], total: 1, totalIsLowerBound: false, unavailable: 0, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 1, kept: 1, reasons: [] }, quiet: false, quietLine: null, weekLine: null,
        triesLine: 'Concord tried 1 time this week and kept 1.', orderNote: 'Newest first.',
      } };
      if (action === 'citizen') return { ok: true, result: {
        citizen: { id: 'citizen-1', name: 'Wren', label: 'Concord citizen' },
        activity: [], total: 0, totalIsLowerBound: true, unavailable: 1, hasMore: false,
      } };
      return { ok: false, error: 'unexpected' };
    });
    render(<TownSquarePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Wren, a Concord citizen/ }));
    expect(await screen.findByText(/Showing 0 of 0 or more/)).toBeInTheDocument();
    expect(screen.getByText(/no longer available to open/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing recorded yet/)).not.toBeInTheDocument();
  });
});

describe('TownSquarePanel pass 2 stale labels', () => {
  it('council and mine refresh failure keeps last read labelled stale', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (<QueryClientProvider client={client}><TownSquarePanel /></QueryClientProvider>);
    const first = rtlRender(ui);
    fireEvent.click(await screen.findByRole('button', { name: 'Council' }));
    expect(await screen.findByText('TEST mend the bridge')).toBeInTheDocument();
    first.unmount();
    lensCall.mockImplementation(async (_d: string, action: string) => {
      if (action === 'week') return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [], total: 0, totalIsLowerBound: false, unavailable: 0, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 0, kept: 0, reasons: [] }, quiet: true,
        quietLine: 'It was a quiet week in town — nothing was made and no council decided anything.',
        weekLine: null, triesLine: 'Nothing was tried this week.', orderNote: 'Newest first.',
      } };
      return { ok: false, error: 'read failed' };
    });
    rtlRender(ui);
    fireEvent.click(await screen.findByRole('button', { name: 'Council' }));
    expect(await screen.findByText('TEST mend the bridge')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Showing the last read — refreshing failed/).length).toBeGreaterThanOrEqual(2));
  });
});

describe('TownSquarePanel pass 3', () => {
  it('week unavailable lower bound said as at least', async () => {
    lensCall.mockImplementation(async (_d: string, action: string) => {
      if (action === 'week') return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [WORKED], total: 1, totalIsLowerBound: true, unavailable: 500, unavailableIsLowerBound: true, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 501, kept: 1, reasons: [] }, quiet: false, quietLine: null,
        weekLine: null, triesLine: 'Concord tried 501 times this week and kept 1.',
        orderNote: 'Newest first. Nothing here is ranked or featured yet.',
      } };
      return { ok: false, error: 'unexpected' };
    });
    render(<TownSquarePanel />);
    expect(await screen.findByText(/At least 500 more were made but are no longer available/)).toBeInTheDocument();
  });
});

describe('TownSquarePanel pass 4', () => {
  it('citizen verified stories behind unavailable head do not read as none openable', async () => {
    lensCall.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      if (action === 'week') return { ok: true, result: {
        window: { start: NOW - 7 * 86_400_000, end: NOW, basis: 'the last seven days' },
        stories: [WORKED], total: 1, totalIsLowerBound: false, unavailable: 0, hasMore: false,
        decisions: [], decisionsTotal: 0, decisionsHasMore: false,
        tries: { total: 1, kept: 1, reasons: [] }, quiet: false, quietLine: null,
        triesLine: 'Concord tried 1 time this week and kept 1.', orderNote: 'Newest first.',
      } };
      if (action === 'citizen') {
        if (Number(input?.offset ?? 0) > 0) return { ok: true, result: {
          citizen: { id: 'citizen-1', name: 'Wren', label: 'Concord citizen' },
          activity: [{ id: 'run:r29', type: 'made', at: WORKED.at, story: { ...WORKED, id: 'run:r29', title: 'TEST kept example 29' } }],
          total: 30, totalIsLowerBound: false, unavailable: 600, unavailableIsLowerBound: false, hasMore: false,
        } };
        return { ok: true, result: {
          citizen: { id: 'citizen-1', name: 'Wren', label: 'Concord citizen' },
          activity: [{ id: WORKED.id, type: 'made', at: WORKED.at, story: WORKED }],
          total: 21, totalIsLowerBound: true, unavailable: 600, unavailableIsLowerBound: true, hasMore: true,
        } };
      }
      return { ok: false, error: 'unexpected' };
    });
    render(<TownSquarePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Wren, a Concord citizen/ }));
    expect(await screen.findByText(/Showing 1 of 21 or more/)).toBeInTheDocument();
    expect(screen.getByText(/At least 600 made things are no longer available to open/)).toBeInTheDocument();
    expect(screen.getByText('TEST worked example')).toBeInTheDocument();
    expect(screen.queryByText(/none of them can be opened any more/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more', exact: true }));
    // Latest page total is exact once the scan exhausts.
    expect(await screen.findByText(/Showing 2 of 30, newest first/)).toBeInTheDocument();
    expect(screen.getByText(/600 made things are no longer available to open/)).toBeInTheDocument();
    expect(screen.queryByText(/At least 600/)).not.toBeInTheDocument();
  });
});
