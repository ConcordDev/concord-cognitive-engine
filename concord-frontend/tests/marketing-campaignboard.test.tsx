/** Marketing, the Campaign Board: what each room shows, what each button asks the server for, and what never appears. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: {}, lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('next/font/google', () => { const f = () => ({ variable: 'font', className: 'font' }); return { Domine: f, Radio_Canada: f }; });

import CampaignBoard, { ROOMS, type Room } from '@/components/marketing/CampaignBoard';
import { byChannel } from '@/components/marketing/board/ResultsRoom';
import { composer, plusDays, postText, room as space, today, type BoardData, type Campaign, type Piece } from '@/components/marketing/board/kit';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const STAGES = [['draft', 'Draft'], ['in_review', 'In review'], ['approved', 'Approved'], ['scheduled', 'Scheduled'], ['run_recorded', 'Out']] as const;
const piece = (o: Partial<Piece> = {}): Piece => ({ id: 'p1', campaignId: 'c1', campaignName: 'Open house', channel: 'x', channelName: 'X', title: 'Come by', body: 'Saturday, 10 to 4.', link: 'https://a.test/', trackedLink: 'https://a.test/?utm_source=x', picture: null, drafted: false, approved: false, date: null, time: null, inCalendar: false, out: null, ...o });
const campaign = (o: Partial<Campaign> = {}): Campaign => ({ id: 'c1', name: 'Open house', goal: 'Get neighbours in', stage: 'draft', stageLabel: STAGES.find((s) => s[0] === (o.stage || 'draft'))![1], audienceGroupId: null, audienceName: null, audienceCount: null, pieces: [piece()], schedule: null, effortPlannedHours: null, effortRecordedHours: 0, effortEntries: [], results: [], source: null, stageEnteredAt: '2026-12-01', ...o });
const group = { id: 'g1', name: 'Newsletter readers', optedInCount: 228, optOutCount: 12, consentSource: 'Signup form', consentDate: '2026-11-01', about: 'Locals', history: [{ date: '2026-11-01', count: 240 }, { date: '2026-12-01', count: 228 }] };
let data: BoardData;
const board = (campaigns: Campaign[], more: Partial<BoardData> = {}): BoardData => ({ stages: STAGES.map(([id, label]) => ({ id, label, count: campaigns.filter((c) => c.stage === id).length })), channels: [['instagram', 'Instagram'], ['x', 'X'], ['email', 'Email'], ['sms', 'Text message'], ['poster', 'Poster or flyer']].map(([id, name]) => ({ id, name })), campaigns, nextStep: null, audienceGroups: [group], audienceNote: 'Counts only.', hours: { planned: 0, used: 0 }, abtests: [], ...more });
let answers: Record<string, unknown>;
const sent = (action: string) => lensRun.mock.calls.map((c) => c[0]).filter((c) => c.action === action).map((c) => c.input);
beforeEach(() => {
  answers = {};
  lensRun.mockReset().mockImplementation(async ({ action }: { action: string }) => (action === 'board-list' ? { data: { ok: true, result: data } } : answers[action] instanceof Error ? { data: { ok: false, error: (answers[action] as Error).message } } : { data: { ok: true, result: answers[action] ?? {} } }));
});
function Host({ start = 'campaigns' as Room }) { const [r, setR] = React.useState<Room>(start); return <CampaignBoard room={r} onRoomChange={setR} />; }
const show = async (d: BoardData, start?: Room) => { data = d; const v = render(<Host start={start} />); await screen.findByRole('navigation'); return v; };
const press = (name: string | RegExp, i = 0) => fireEvent.click(screen.getAllByRole('button', { name })[i]);
const type = (label: string | RegExp, value: string, i = 0) => fireEvent.change(screen.getAllByLabelText(label)[i], { target: { value } });

describe('campaigns', () => {
  it('starts with one form and opens the campaign it made', async () => {
    await show(board([])); answers['board-campaign-create'] = { campaign: { id: 'c1' } };
    type('Name', 'Open house'); type('What it is for', 'Get neighbours in'); data = board([campaign({ pieces: [] })]);
    press('Start campaign');
    expect(await screen.findByText(/Campaign started/)).toBeTruthy(); expect(sent('board-campaign-create')[0]).toMatchObject({ name: 'Open house' });
    expect(screen.getByText(/Add the first piece/)).toBeTruthy();
  });
  it('shows each campaign in its stage, finds words inside pieces, and changes details', async () => {
    await show(board([campaign(), campaign({ id: 'c2', name: 'Winter menu', stage: 'approved', pieces: [piece({ id: 'p2', campaignId: 'c2', campaignName: 'Winter menu', body: 'Soup', date: today() })] })]));
    expect(within(screen.getByRole('region', { name: 'Draft' })).getByText('Open house')).toBeTruthy();
    type('Find a campaign', 'soup'); expect(within(screen.getByRole('region', { name: 'Draft' })).queryByRole('button')).toBeNull();
    type('Find a campaign', 'zzz'); expect(screen.getByText(/Nothing matches/)).toBeTruthy(); type('Find a campaign', '');
    press(/^Open house/); press('Change details'); type('What it is for', 'Fill the shop'); press('Save');
    await waitFor(() => expect(sent('board-campaign-update')[0]).toMatchObject({ id: 'c1', goal: 'Fill the shop' }));
    press('Delete Open house'); press('Yes, delete Open house'); await waitFor(() => expect(sent('board-campaign-delete')).toEqual([{ id: 'c1' }]));
  });
  it('approves, schedules and marks as out, one step at a time', async () => {
    await show(board([campaign({ stage: 'in_review' })]));
    press('Approve these words'); await waitFor(() => expect(sent('board-approve')).toEqual([{ id: 'c1' }]));
    data = board([campaign({ stage: 'approved', pieces: [piece({ approved: true })] })]); press('Back to draft'); await screen.findByText(/Put it in your Calendar/);
    answers['board-stage-move'] = { campaign: { schedule: { state: 'record_only' } } }; type('Date', plusDays(today(), 2)); press('Schedule');
    expect(await screen.findByText(/Calendar did not take it/)).toBeTruthy(); expect(sent('board-stage-move').at(-1)).toMatchObject({ to: 'scheduled', scheduleDate: plusDays(today(), 2) });
    const write = vi.fn().mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText: write } });
    press('Copy words'); await screen.findByText('Words copied.'); expect(write.mock.calls[0][0]).toContain('Saturday');
    expect(screen.getByRole('link', { name: 'Open X' }).getAttribute('href')).toContain('twitter.com/intent');
    press('Mark as out'); await waitFor(() => expect(sent('board-piece-out')[0]).toMatchObject({ pieceId: 'p1', date: today() }));
  });
  it('says what is due, and a piece that is out can be taken back', async () => {
    await show(board([campaign({ stage: 'run_recorded', pieces: [piece({ approved: true, date: today(), out: { date: today(), url: 'https://x.test/1' } })] }), campaign({ id: 'c3', name: 'Late one', stage: 'scheduled', schedule: { date: '2026-01-01', state: 'calendar_confirmed', label: 'In your Calendar.' }, pieces: [piece({ id: 'p3', campaignId: 'c3', campaignName: 'Late one', date: '2026-01-01', time: '10:00', inCalendar: true })] })], { nextStep: { do: 'post', campaignId: 'c3', label: 'Post “Late one” on X.' } }));
    press('1 piece past the date'); press('Take off the schedule'); await waitFor(() => expect(sent('board-stage-move')[0]).toMatchObject({ id: 'c3', to: 'approved' }));
    press('Post “Late one” on X.'); press(/^Open house, X/); press('It is not out yet'); await waitFor(() => expect(sent('board-piece-out')[0]).toMatchObject({ undo: true }));
    press('Record results'); expect(await screen.findByRole('region', { name: 'Record results' })).toBeTruthy();
  });
});

describe('writing', () => {
  it('counts the room on the channel, drafts on request, and keeps the refusal beside the work', async () => {
    await show(board([campaign({ stage: 'approved', pieces: [piece({ approved: true })] })]));
    press('Change the X piece'); type(/^Words/, 'x'.repeat(300)); expect(screen.getByText(/too long for X/)).toBeTruthy(); expect(screen.getByText(/sends them back to be read again/)).toBeTruthy();
    press(/first draft/); type('Facts it should use', 'Free entry'); answers['board-draft'] = { words: 'Come by on Saturday.' }; press('Write over my words');
    expect(await screen.findByText(/Drafted by AI/)).toBeTruthy(); expect(sent('board-draft')[0]).toMatchObject({ facts: 'Free entry', channel: 'x' });
    answers['board-piece-save'] = new Error('“Hurry” rushes people.'); press('Save piece'); expect((await screen.findByRole('alert')).textContent).toContain('rushes people');
    answers['board-piece-save'] = { readAgain: true }; press('Save piece'); expect(await screen.findByText(/back in review/)).toBeTruthy(); expect(sent('board-piece-save').at(-1)).toMatchObject({ pieceId: 'p1', origin: 'generated_draft', body: 'Come by on Saturday.' });
    press('Remove the X piece'); press('Yes, remove the X piece'); await waitFor(() => expect(sent('board-piece-delete')).toHaveLength(1));
  });
  it('knows how each channel wants its words', () => {
    const p = { channel: 'x', title: 'Hi', body: 'There', trackedLink: `https://a.test/${'y'.repeat(200)}` };
    expect(space(p)).toEqual({ used: 2 + 2 + 5 + 2 + 23, max: 280 }); expect(space({ ...p, channel: 'poster' })).toBeNull();
    expect(postText({ ...p, channel: 'email', trackedLink: '' })).toBe('There'); expect(composer({ ...p, channel: 'email', trackedLink: '' })).toBe('mailto:?subject=Hi&body=There');
    for (const c of ['bluesky', 'linkedin', 'facebook', 'sms']) expect(composer({ ...p, channel: c })).toBeTruthy();
    expect(composer({ ...p, channel: 'instagram' })).toBeNull();
  });
});

describe('the other rooms', () => {
  it('content: every piece, by channel and by state', async () => {
    await show(board([campaign({ pieces: [piece(), piece({ id: 'p2', channel: 'email', channelName: 'Email', title: 'News', approved: true })] })]), 'content');
    expect(screen.getByText('2 pieces')).toBeTruthy(); type('Channel', 'email'); expect(screen.getByText('1 of 2 pieces')).toBeTruthy(); type('Which pieces', 'todo'); expect(screen.getByText('No pieces match.')).toBeTruthy();
    type('Which pieces', ''); press(/Open Open house: Email/); expect(await screen.findByRole('region', { name: 'Open house' })).toBeTruthy();
  });
  it('content: says so when nothing is written', async () => { await show(board([]), 'content'); press('Go to campaigns'); expect(await screen.findByText('Start your first campaign')).toBeTruthy(); });
  it('audience: counts, where they agreed, joining and leaving', async () => {
    await show(board([campaign({ audienceGroupId: 'g1' })]), 'audience');
    expect(screen.getByText('228')).toBeTruthy(); expect(screen.getByText(/Agreed through: Signup form/)).toBeTruthy(); expect(screen.getByRole('img', { name: /From 240/ })).toBeTruthy();
    type('How many', '3'); press('Left'); await waitFor(() => expect(sent('board-audience-optout')).toEqual([{ id: 'g1', count: 3 }]));
    type('Name', 'Texts'); type('How many people', '9'); type(/Where they agreed/, 'At the till'); press('Add group'); await waitFor(() => expect(sent('board-audience-create')[0]).toMatchObject({ name: 'Texts', optedInCount: 9, consentSource: 'At the till' }));
    press('Remove Newsletter readers'); press('Yes, remove Newsletter readers'); await waitFor(() => expect(sent('board-audience-delete')).toHaveLength(1));
  });
  it('results: compares channels, records counts, and calls a test only when it can', async () => {
    const result = { id: 'r1', date: '2026-12-01', sourceLabel: 'Analytics', views: 200, saves: null, clicks: 20, conversions: 4, pieceId: 'p1', channel: 'x', priorCampaignName: null, rates: { saveRatePct: null, clickRatePct: 10, conversionRatePct: 20 } };
    const side = (label: string, visitors: number, conversions: number) => ({ label, visitors, conversions, conversionRate: visitors ? (conversions / visitors) * 100 : 0 });
    await show(board([campaign({ stage: 'run_recorded', results: [result, { ...result, id: 'r2', priorCampaignName: 'Last year' }] }), campaign({ id: 'c2', name: 'Draft one', pieces: [] })], { abtests: [{ id: 't1', name: 'Subject', variantA: side('Plain', 500, 20), variantB: side('Warm', 500, 50), winner: 'b', verdict: 'significant' }, { id: 't2', name: 'Photo', variantA: side('Cat', 10, 1), variantB: side('Dog', 10, 2), winner: 'b', verdict: 'not_enough_data' }] }), 'results');
    expect(screen.getByText('10.0%')).toBeTruthy(); expect(screen.getByText('Last year')).toBeTruthy(); expect(screen.getByText(/Warm did better/)).toBeTruthy(); expect(screen.getByText(/Too close to call/)).toBeTruthy();
    type('Views', '90'); type('Numbers from', 'other'); type('Where', 'Box office'); press('Record results'); await waitFor(() => expect(sent('board-results-record')[0]).toMatchObject({ campaignId: 'c1', views: '90', sourceLabel: 'Box office' }));
    type(/^Campaign/, 'c2'); expect(screen.getByLabelText(/Which earlier campaign/)).toBeTruthy();
    type('Saw it', '5'); type('Acted on it', '1'); press('Add numbers'); await waitFor(() => expect(sent('abtest-record')[0]).toMatchObject({ id: 't1', variant: 'a', visitors: 5, conversions: 1 }));
    type('What you are testing', 'Price'); type('First version', 'A'); type('Second version', 'B'); press('Start a test'); await waitFor(() => expect(sent('abtest-create')).toHaveLength(1));
    press('Remove Subject'); press('Yes, remove Subject'); await waitFor(() => expect(sent('abtest-delete')).toHaveLength(1)); press(/^Remove results/); press(/^Yes, remove results/); await waitFor(() => expect(sent('board-results-delete')[0]).toMatchObject({ entryId: 'r1' }));
    expect(byChannel([result, { ...result, clicks: null }], () => 'X')).toEqual([{ name: 'X', views: 200, clicks: 20, rate: 10 }]);
  });
  it('budget: hours only', async () => {
    await show(board([campaign({ effortPlannedHours: 2, effortRecordedHours: 3, effortEntries: [{ id: 'e1', hours: 3, date: '2026-12-01', note: 'Photos' }] })], { hours: { planned: 2, used: 3 } }), 'budget');
    expect(screen.getByText(/1h over the 2h planned/)).toBeTruthy(); type('Hours', '1.5'); press('Add time'); await waitFor(() => expect(sent('board-effort-record')[0]).toMatchObject({ campaignId: 'c1', hours: 1.5 }));
    press(/^Remove 3 hours/); press(/^Yes, remove 3 hours/); await waitFor(() => expect(sent('board-effort-delete')[0]).toMatchObject({ entryId: 'e1' }));
  });
});

describe('the board', () => {
  it('says when it would not load, and tries again', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'No connection.' } }); data = board([]); render(<Host />);
    expect((await screen.findByRole('alert')).textContent).toContain('No connection.'); press('Try again'); expect(await screen.findByText('Start your first campaign')).toBeTruthy();
  });
  it('adds from a spreadsheet and says what was left out', async () => {
    const { container } = await show(board([campaign()])); answers['board-import'] = { added: 1, deduped: 1, rejected: [{ row: 2, reason: 'Say what it is for.' }] };
    const input = container.querySelector('input[accept*="csv"]') as HTMLInputElement; const file = new File([''], 'plan.csv'); file.text = async () => 'Name,Goal,Hours\nFair,Book a stall,4\nX,,\n';
    fireEvent.change(input, { target: { files: [file] } }); expect(await screen.findByText(/1 campaign added. 1 already here. 1 left out. Say what it is for./)).toBeTruthy();
    expect(sent('board-import')[0]).toMatchObject({ sourceName: 'plan.csv', rows: [{ name: 'Fair', goal: 'Book a stall', effortPlannedHours: '4' }, { name: 'X' }] });
  });
  it('never offers to buy, send or publish', async () => {
    for (const [id] of ROOMS) { const v = await show(board([campaign({ stage: 'approved', pieces: [piece({ approved: true })] })]), id); for (const b of screen.getAllByRole('button')) expect(b.textContent).not.toMatch(/\b(boost|buy|publish|send|pay|spend)\b/i); expect(v.container.textContent).not.toMatch(/[$€£]\s?\d/); v.unmount(); }
  });
  it('the manifest describes the board that is there', () => {
    const m = LENS_MANIFESTS.find((x) => x.domain === 'marketing')!; expect(m.macros.list).toBe('marketing.board-list'); expect(m.actions).toContain('board-piece-save');
  });
});
