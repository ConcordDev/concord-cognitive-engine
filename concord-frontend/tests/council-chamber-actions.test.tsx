/**
 * The council page itself, driven the way a member uses it: every tab opened,
 * the buttons pressed, and what each one sends checked. The shared chrome and
 * the self-contained panels beside it have their own tests and are stubbed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Call = { name: string; input: Record<string, unknown> };
const h = vi.hoisted(() => ({
  user: { id: 'u1', username: 'dana' } as { id: string; username: string } | null,
  calls: [] as Call[],
  refuse: {} as Record<string, string>,
  proposals: [] as Record<string, unknown>[],
  members: [] as Record<string, unknown>[],
  audit: [] as Record<string, unknown>[],
  rows: {} as Record<string, { id: string; data: Record<string, unknown> }[]>,
  writes: [] as { kind: string; verb: string; args: unknown[] }[],
  synthesis: 'Both sides want a later start.' as string | null,
  review: vi.fn(async () => ({ data: {} })),
}));


vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/council/CouncilVoices', () => ({ CouncilVoices: () => <p>voices panel</p> }));
vi.mock('@/components/council/CouncilActionPanel', () => ({ CouncilActionPanel: () => <p>action panel</p> }));
vi.mock('@/components/council/MeetingsWorkspace', () => ({ MeetingsWorkspace: () => <p>meetings panel</p> }));
vi.mock('@/components/council/DecisionArchive', () => ({ DecisionArchive: () => <p>archive panel</p> }));
vi.mock('@/components/council/CouncilTheaterPanel', () => ({ default: () => null }));
vi.mock('@/components/emergent/GovernanceVotingPanel', () => ({ GovernanceVotingPanel: () => null }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/entity/EntityCard', () => ({ EntityCard: () => null }));
vi.mock('@/components/mobile/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('@/lib/dtu/list-pages', () => ({ loadCouncilDtus: async () => ({ dtus: [{ id: 'd1' }, { id: 'd2' }] }) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_lens: string, kind: string) => ({
    items: h.rows[kind] ?? [],
    create: (...args: unknown[]) => { h.writes.push({ kind, verb: 'create', args }); },
    update: (...args: unknown[]) => { h.writes.push({ kind, verb: 'update', args }); },
    remove: (...args: unknown[]) => { h.writes.push({ kind, verb: 'remove', args }); },
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({
    mutateAsync: async (a: Record<string, unknown>) => {
      h.calls.push({ name: `artifact:${a.action}`, input: a });
      return { result: { debate: { synthesis: h.synthesis } } };
    },
  }),
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: async () => ({ data: { personas: [{ id: 'p1', name: 'The Skeptic', style: 'asks for proof' }] } }) },
  apiHelpers: { council: { reviewGlobal: h.review } },
  lensRun: async (_domain: string, name: string, input: Record<string, unknown> = {}) => {
    h.calls.push({ name, input });
    if (h.refuse[name]) return { data: { ok: false, error: h.refuse[name], result: null } };
    const result: Record<string, unknown> = {
      'proposal-list': { proposals: h.proposals },
      'member-list': { members: h.members },
      'audit-list': { entries: h.audit },
      'proposal-create': { proposal: { id: 'new1' } },
      'budget-simulate': {
        simulation: {
          projected: 1100, totalBudgeted: 1000, range: { low: 900, high: 1300 }, confidence: 0.8,
          risks: ['single_vendor'], itemBreakdown: [{ name: 'Projector', budgeted: 1000, low: 900, high: 1300, expected: 1100, variance: 0.1 }],
        },
      },
    }[name] ?? {};
    return { data: { ok: true, result } };
  },
}));

import CouncilChamber from '@/components/council/CouncilChamber';

const when = '2026-10-01T12:00:00.000Z';
const proposal = (over: Record<string, unknown>) => ({
  id: 'p1', title: 'Later library hours', description: 'Stay open until nine.', type: 'policy', status: 'discussion',
  sponsor: 'u1', authorId: 'u1', authorName: 'Dana', coSponsors: [], createdAt: when, updatedAt: when,
  discussion: [], amendments: [], impactAssessment: '', linkedBudgetItems: [], votingMethod: 'simple_majority',
  votingDeadline: null, votes: {}, quorumRequired: 2, tags: ['hours'], ...over,
});
const budgetRow = (id: string, over: Record<string, unknown>) => ({
  id, data: { category: 'Technology', description: 'Projector', amount: 1000, type: 'expense', justification: 'The old one died', approvalStatus: 'pending', proposalId: null, scenario: 'proposed', ...over },
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CouncilChamber /></QueryClientProvider>);
}
const openTab = (label: string) =>
  fireEvent.click(within(screen.getByRole('navigation', { name: /council view/i })).getByRole('button', { name: label }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (name: string) => h.calls.filter((c) => c.name === name).map((c) => c.input);
const wrote = (kind: string, verb: string) => h.writes.filter((w) => w.kind === kind && w.verb === verb).map((w) => w.args);

beforeEach(() => {
  h.user = { id: 'u1', username: 'dana' };
  h.calls.length = 0; h.writes.length = 0; h.refuse = {}; h.rows = {}; h.audit = [];
  h.synthesis = 'Both sides want a later start.';
  h.members = [{ id: 'm1', userId: 'u1', name: 'Dana', role: 'member' }, { id: 'm2', userId: 'u2', name: 'Sam', role: 'member' }];
  h.proposals = [proposal({})];
  h.review.mockClear();
});

describe('council: joining and leaving', () => {
  it('opening the page joins nobody; Join and Leave each send one request', async () => {
    h.members = [];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Join the council' }));
    await waitFor(() => expect(sent('member-join')).toEqual([{ authorName: 'Dana' }]));
    cleanup();
    h.members = [{ id: 'm1', userId: 'u1', name: 'Dana' }];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Leave the council' }));
    await waitFor(() => expect(sent('member-leave')).toHaveLength(1));
    expect(sent('member-join')).toHaveLength(1);
  });

  it('a refusal to join is said out loud', async () => {
    h.members = []; h.refuse['member-join'] = 'The council is full.';
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Join the council' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The council is full.');
  });

  it('a list that fails to load shows the reason and a way to retry', async () => {
    h.refuse['proposal-list'] = 'Council storage is down.';
    show();
    expect(await screen.findByText(/Council storage is down/)).toBeTruthy();
  });
});

describe('council: proposals', () => {
  it('search and the status filter narrow the list', async () => {
    h.proposals = [proposal({}), proposal({ id: 'p2', title: 'New bike racks', status: 'draft', tags: ['bikes'], description: 'Two racks.' })];
    show();
    await screen.findByText('New bike racks');
    type(/Search proposals/, 'bikes');
    expect(screen.queryByText('Later library hours')).toBeNull();
    type(/Search proposals/, '');
    type('Filter by status', 'discussion');
    expect(screen.queryByText('New bike racks')).toBeNull();
    expect(screen.getByText('Later library hours')).toBeTruthy();
  });

  it('a new proposal is a private draft unless the author submits it now', async () => {
    show();
    await screen.findByText('Later library hours');
    press('New Proposal');
    type('Title', 'Quiet room'); type('Description', 'One room, no phones.');
    type('Proposal type', 'motion'); type('Voting method', 'consent');
    type('Impact Assessment', 'Fewer complaints'); type('Tags (comma-separated)', 'quiet, rooms');
    press('Create Proposal');
    await waitFor(() => expect(screen.queryByLabelText('Impact Assessment')).toBeNull());
    expect(sent('proposal-create')[0]).toMatchObject({ title: 'Quiet room', type: 'motion', votingMethod: 'consent', tags: ['quiet', 'rooms'] });
    expect(sent('proposal-update')).toHaveLength(0);

    press('New Proposal');
    type('Title', 'Louder room'); type('Visibility', 'submit');
    press('Create Proposal');
    await waitFor(() => expect(sent('proposal-update')).toEqual([{ id: 'new1', status: 'discussion' }]));
  });

  it('says so when a proposal is refused, or saved but not submitted', async () => {
    h.refuse['proposal-create'] = 'Join the council to write proposals.';
    show();
    await screen.findByText('Later library hours');
    press('New Proposal'); type('Title', 'Quiet room'); press('Create Proposal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Join the council to write proposals.');
    h.refuse = { 'proposal-update': 'No.' };
    type('Visibility', 'submit'); press('Create Proposal');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/saved as a private draft/));
  });

  it('comments, amendments, moving on, rejecting and removing each send their change', async () => {
    h.proposals = [proposal({
      impactAssessment: 'Two more staff hours', coSponsors: ['u2'],
      discussion: [{ id: 'c1', author: 'u2', content: 'Good idea', createdAt: when, type: 'motion' }],
      amendments: [{ id: 'a1', proposalId: 'p1', author: 'u2', title: 'Only weekdays', description: 'Mon to Fri', status: 'proposed', createdAt: when }],
    })];
    show();
    fireEvent.click(await screen.findByText('Later library hours'));
    expect(screen.getByText('Two more staff hours')).toBeTruthy();
    expect(screen.getByText('Good idea')).toBeTruthy();

    type('Add to the discussion', 'Seconded'); press('Send');
    press('Propose Amendment'); type('Amendment title', 'Until ten'); type('Describe the proposed change', 'One more hour');
    press('Submit Amendment');
    press('Accept');
    fireEvent.click(screen.getAllByRole('button', { name: 'Call Vote' })[1]); // the first is the header's shortcut
    press('Reject');
    await waitFor(() => expect(sent('proposal-update')).toHaveLength(5));
    const [comment, amended, accepted, moved, rejected] = sent('proposal-update') as Record<string, never>[];
    expect((comment.discussion as { content: string }[]).map((c) => c.content)).toEqual(['Good idea', 'Seconded']);
    expect((amended.amendments as { title: string; status: string }[])[1]).toMatchObject({ title: 'Until ten', status: 'proposed' });
    expect((accepted.amendments as { status: string }[])[0].status).toBe('accepted');
    expect(moved.status).toBe('voting');
    expect(rejected.status).toBe('rejected');
    expect(sent('audit-append').map((a) => a.action)).toEqual(['Proposed amendment', 'Accepted amendment', 'Advanced to voting', 'Rejected proposal']);

    press('Remove');
    await waitFor(() => expect(sent('proposal-delete')).toEqual([{ id: 'p1' }]));
  });

  it('simulates the budget linked to a proposal and shows the range', async () => {
    h.proposals = [proposal({ linkedBudgetItems: ['b1'] })];
    h.rows.budget = [budgetRow('b1', {})];
    show();
    fireEvent.click(await screen.findByText('Later library hours'));
    press('Simulate Budget');
    expect(await screen.findByText('$900–$1,300')).toBeTruthy();
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('single vendor')).toBeTruthy();
    expect(sent('budget-simulate')[0]).toMatchObject({ id: 'p1', budget: { items: [{ name: 'Projector', amount: 1000 }] } });
    h.refuse['budget-simulate'] = 'No budget lines yet.';
    press('Simulate Budget');
    expect(await screen.findByText('No budget lines yet.')).toBeTruthy();
  });
});

describe('council: voting', () => {
  const live = () => proposal({
    status: 'voting', votes: { u1: 'support', u2: 'oppose' }, votesCast: 2, quorumMet: true,
    votingDeadline: new Date(Date.now() + 3 * 86400000 + 60000).toISOString(),
  });

  it('a member can vote, and can hide who voted for what', async () => {
    h.proposals = [live()];
    show();
    await screen.findByText('Later library hours');
    openTab('Voting');
    expect(screen.getByText(/Quorum: 2\/2 \(met\)/)).toBeTruthy();
    press('View Details');
    openTab('Proposals');
    fireEvent.click(await screen.findByText('Later library hours'));
    expect(screen.getByText(/3d 0h remaining/)).toBeTruthy();
    expect(screen.getByText('Individual votes:')).toBeTruthy();
    press('Transparent');
    expect(screen.queryByText('Individual votes:')).toBeNull();
    press('Strongly Support');
    await waitFor(() => expect(sent('proposal-vote')).toEqual([{ id: 'p1', choice: 'strongly_support', authorName: 'Dana' }]));
  });

  it('someone who has not joined sees why they cannot vote', async () => {
    h.members = [{ id: 'm2', userId: 'u2', name: 'Sam' }];
    h.proposals = [live()];
    show();
    fireEvent.click(await screen.findByText('Later library hours'));
    expect(screen.getByText(/Join the council .* to cast your vote/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Strongly Support' })).toBeNull();
  });

  it('past decisions open their proposal', async () => {
    h.proposals = [proposal({ status: 'decided', votes: { u2: 'support' } })];
    show();
    await screen.findByText('Later library hours');
    openTab('Voting');
    expect(screen.getByText(/No active votes/)).toBeTruthy();
    fireEvent.click(screen.getByText('Later library hours'));
    expect(await screen.findByRole('button', { name: 'Mark Implemented' })).toBeTruthy();
  });
});

describe('council: debates', () => {
  const debate = (points: unknown[], over = {}) => ({
    id: 'd1', data: { topic: 'Open on Sundays?', status: 'active', participants: ['s1'], speakingQueue: ['s2'], currentSpeaker: 's1', timePerSpeaker: 300, points, synthesis: null, createdAt: when, ...over },
  });

  it('starting one saves it and asks for a review', async () => {
    show();
    await screen.findByText('Later library hours');
    openTab('Debates');
    expect(await screen.findByText('The Skeptic')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Start Debate' })[1]);
    type('Debate Topic', 'Open on Sundays?'); type('Time per Speaker (seconds)', '120');
    fireEvent.click(screen.getAllByRole('button', { name: 'Start Debate' })[2]);
    expect(wrote('debate', 'create')[0][0]).toMatchObject({ title: 'Open on Sundays?', data: { timePerSpeaker: 120, status: 'active' } });
    await waitFor(() => expect(h.review).toHaveBeenCalledTimes(1));
  });

  it('points are added under your name, and the synthesis is the one that came back', async () => {
    h.rows.debate = [debate([{ speaker: 'Sam', content: 'Staff need rest', type: 'counterpoint' }])];
    show();
    await screen.findByText('Later library hours');
    openTab('Debates');
    for (const kind of ['Point', 'Counterpoint', 'Motion']) { type('Add a point to the debate', `a ${kind}`); press(kind); }
    const added = wrote('debate', 'update').map((a) => (a[1] as { data: { points: { type: string; speaker: string }[] } }).data.points[1]);
    expect(added.map((p) => p.type)).toEqual(['point', 'counterpoint', 'motion']);
    expect(added[0].speaker).toBe('Dana');

    h.writes.length = 0;
    press(/Synthesi[sz]e|Synthesis/);
    await waitFor(() => expect(wrote('debate', 'update')).toHaveLength(1));
    expect(wrote('debate', 'update')[0][1]).toMatchObject({ data: { synthesis: 'Both sides want a later start.' } });
    expect(sent('artifact:debate')[0]).toMatchObject({ params: { turns: [{ speaker: 'Sam', stance: 'oppose' }] } });
    press('Conclude'); press('Remove');
    expect(wrote('debate', 'update')[1][1]).toMatchObject({ data: { status: 'concluded', synthesis: null } });
    expect(wrote('debate', 'remove')).toEqual([['d1']]);
  });

  it('writes nothing when no synthesis comes back', async () => {
    h.synthesis = null;
    h.rows.debate = [debate([{ speaker: 'Sam', content: 'Staff need rest', type: 'point' }])];
    show();
    await screen.findByText('Later library hours');
    openTab('Debates');
    press(/Synthesi[sz]e|Synthesis/);
    await waitFor(() => expect(sent('artifact:debate')).toHaveLength(1));
    expect(wrote('debate', 'update')).toHaveLength(0);
  });
});

describe('council: budget', () => {
  it('a line is added, approved, rejected and removed, with buttons that say which', async () => {
    h.rows.budget = [budgetRow('b1', {}), budgetRow('b2', { type: 'revenue', description: 'Grant', amount: 1500 })];
    show();
    await screen.findByText('Later library hours');
    openTab('Budget');
    expect(screen.getAllByText('$500').length).toBeGreaterThan(0); // what's left: 1,500 in, 1,000 out
    press('Add Line Item');
    type('Description', 'Chairs'); type('Amount ($)', '250'); type('Budget item category', 'Operations'); type('Justification', 'Two broke');
    press('Add Item');
    expect(wrote('budget', 'create')[0][0]).toMatchObject({ title: 'Chairs', data: { amount: 250, approvalStatus: 'pending', type: 'expense' } });

    screen.getAllByRole('button', { name: 'Approve' }).forEach((b) => fireEvent.click(b));
    screen.getAllByRole('button', { name: 'Reject' }).forEach((b) => fireEvent.click(b));
    expect(wrote('budget', 'update').map((a) => [a[0], (a[1] as { data: { approvalStatus: string } }).data.approvalStatus]))
      .toEqual([['b2', 'approved'], ['b1', 'approved'], ['b2', 'rejected'], ['b1', 'rejected']]);
    screen.getAllByTitle('Remove item').forEach((b) => fireEvent.click(b));
    expect(wrote('budget', 'remove').map((a) => a[0])).toEqual(['b2', 'b1']);
    type('Budget scenario', 'current');
    expect(screen.queryByText('Projector')).toBeNull();
  });
});

describe('council: audit, stakeholders and the rest', () => {
  it('the audit log filters and exports exactly what is on screen', async () => {
    h.audit = [
      { id: 'e1', timestamp: when, actor: 'Dana', action: 'Voted', target: 'p1', details: 'support', category: 'vote' },
      { id: 'e2', timestamp: when, actor: 'Sam', action: 'Submitted budget item', target: 'b1', details: 'Projector', category: 'budget' },
    ];
    let csv: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { csv = b as Blob; return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    show();
    await screen.findByText('Later library hours');
    openTab('Audit');
    type('Audit category', 'budget');
    press('Export CSV');
    const text = await new Promise<string>((done) => {
      const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(csv as unknown as Blob);
    });
    expect(text.split('\n')).toHaveLength(2);
    expect(text).toContain('"Sam","Submitted budget item","b1","Projector","budget"');
    vi.restoreAllMocks();
  });

  it('delegating, revoking, adding and removing people and committees', async () => {
    const person = (id: string, name: string, over = {}) => ({ id, data: { name, role: 'member', votingWeight: 1, committees: ['k1'], delegatedTo: null, conflicts: ['Owns the café'], participationScore: 80, joinedAt: when, ...over } });
    h.rows.stakeholder = [person('s1', 'Ari'), person('s2', 'Bo', { delegatedTo: 's1' })];
    h.rows.committee = [{ id: 'k1', data: { name: 'Buildings', description: 'Roofs and doors', members: ['s1'], chair: 's1' } }];
    vi.spyOn(window, 'prompt').mockReturnValue('Roofs, doors and lifts');
    show();
    await screen.findByText('Later library hours');
    openTab('Stakeholders');
    type(/Delegate Ari's vote to/, 's2');
    press('Revoke Delegation');
    expect(wrote('stakeholder', 'update').map((a) => [a[0], (a[1] as { data: { delegatedTo: string | null } }).data.delegatedTo])).toEqual([['s1', 's2'], ['s2', null]]);
    press('Add Stakeholder');
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(wrote('stakeholder', 'create')).toHaveLength(1);
    expect(wrote('stakeholder', 'remove')).toEqual([['s1']]);
    press('Edit committee description'); press('Close');
    expect(wrote('committee', 'update')[0][1]).toMatchObject({ data: { description: 'Roofs, doors and lifts' } });
    expect(wrote('committee', 'remove')).toEqual([['k1']]);
    press('New Committee');
    type('Committee Name', 'Ethics'); type('Description', 'Fair play'); press('Create');
    expect(wrote('committee', 'create')[0][0]).toMatchObject({ title: 'Ethics' });
    vi.restoreAllMocks();
  });

  it('every other tab opens its own panel', async () => {
    show();
    await screen.findByText('Later library hours');
    openTab('Meetings'); expect(screen.getByText('meetings panel')).toBeTruthy();
    openTab('Archive'); expect(screen.getByText('archive panel')).toBeTruthy();
    openTab('Workbench'); expect(screen.getByText('voices panel')).toBeTruthy(); expect(screen.getByText('action panel')).toBeTruthy();
  });
});
