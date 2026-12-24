/** Bounties, the Commission Board: loading, trouble, empty, and the work itself with the server's real shapes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';

const lensRun = vi.fn(), keepFile = vi.fn(), saveFile = vi.fn();
let query = '';
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/keep-file', () => ({ FILE_TYPES: ['application/pdf', 'image/png'], keepFile: (...a: unknown[]) => keepFile(...a), saveFile: (...a: unknown[]) => saveFile(...a) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
import BountiesPage from '@/app/lenses/bounties/page';

const at = '2026-12-20T15:00:00.000Z';
const base = {
  id: 'c1', title: 'Poster for the fair', brief: 'An A3 poster.', kind: 'design', kindName: 'Design and art', level: 'anyone', levelName: 'No experience needed', size: 'day', sizeName: 'About a day', status: 'open', late: false, due: '2099-01-02', tz: 'UTC', links: ['https://example.com/a'],
  pick: 'first', seenBy: 'everyone', advisory: null, role: null as string | null, poster: 'Ann', worker: null as string | null, workerFinished: 0, claimedAt: null, finishedAt: null, thanks: null, createdAt: at, updatedAt: at, steps: [{ id: 's1', title: 'Two sketches', status: 'open' }], questions: [], versions: 0,
  asks: [], asked: false, invited: [], hidden: false, claimNote: null, files: [], notes: [], work: [], disputes: [], disputed: false, history: [{ text: 'posted this', name: 'Ann', at }, { text: 'changed it', name: 'Ann', at }], task: null, inCalendar: false,
};
const said = (over = {}) => ({ id: 'q1', name: 'Ann', mine: false, fromPoster: true, body: 'Portrait please.', at, ...over });
const work = (over = {}) => ({ id: 'w1', version: 1, name: 'Ben', summary: 'First version', link: 'https://example.com/v1', commit: null, files: [{ id: 'f1', name: 'v1.png', mime: 'image/png', size: 3, url: '/f1' }], status: 'waiting', answer: null, late: false, at, ...over });
const dispute = (over = {}) => ({ id: 'd1', status: 'open', mine: false, by: 'Ann', said: [said({ body: 'The sponsors are missing.' })], offer: { mine: false, by: 'Ann', words: 'One more version.', then: 'carry_on', thenName: 'Carry on with the work' }, agreed: null, at, endedAt: null, ...over });
const state = (rows: object[], over = {}) => ({ commissions: rows, next: null, signedIn: true, kinds: { design: 'Design and art', bug: 'Bug fix', other: 'Something else' }, levels: { anyone: 'No experience needed', expert: 'Expert' }, sizes: { day: 'About a day' }, outcomes: { carry_on: 'Carry on with the work', close: 'Close it' }, rewardsOpen: false, ...over });
let answers: Record<string, unknown>;
const good = (result: unknown) => ({ data: { ok: true, result } });
const board = (rows: object[], over = {}) => { answers['board-state'] = state(rows, over); };
const calls = (action: string) => lensRun.mock.calls.map((c) => c[0]).filter((c) => c.action === action).map((c) => c.input);
beforeEach(() => {
  lensRun.mockReset(); keepFile.mockReset(); saveFile.mockReset(); query = ''; answers = {};
  lensRun.mockImplementation(async ({ action }: { action: string }) => { const a = answers[action]; return a instanceof Error ? { data: { ok: false, error: a.message, ...a } } : good(a ?? { commission: { ...base, id: 'c1' } }); });
  keepFile.mockImplementation(async (_f: File, _t: string, hand: (id: string) => Promise<unknown>) => hand('m1'));
});
const openCard = async (name = /Poster for the fair/) => { fireEvent.click(await screen.findByRole('button', { name })); return screen.findByRole('article'); };
const room = async (name: string) => fireEvent.click(within(await screen.findByRole('navigation', { name: 'Rooms' })).getByRole('button', { name: new RegExp(`^${name}`) }));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('the Commission Board', () => {
  it('says it is opening, then says plainly when it cannot, and tries again', async () => {
    answers['board-state'] = new Error('The board could not be opened.');
    render(<BountiesPage />);
    expect(screen.getByRole('status').textContent).toBe('Opening the board');
    expect((await screen.findByRole('alert')).textContent).toContain('The board could not be opened.');
    board([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Nobody has pinned anything up yet/)).toBeTruthy();
    expect(screen.getByText('Rewards are not open yet, so nothing is paid or held through Concord.')).toBeTruthy();
    expect(lensRun.mock.calls[0][0].inlineError).toBe(true);
  });

  it('sorts cards into columns and narrows by kind and words', async () => {
    board([base, { ...base, id: 'c2', title: 'Export drops a row', kind: 'bug', kindName: 'Bug fix', status: 'claimed', worker: 'Ben' }, { ...base, id: 'c3', title: 'Old logo', status: 'finished', worker: 'Ben' }]);
    render(<BountiesPage />);
    expect(within(await screen.findByRole('region', { name: 'Open' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: 'Claimed' })).getByText('Ben is on it')).toBeTruthy();
    expect(screen.queryByText('Old logo')).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Kind of work' })).getByRole('button', { name: /^Bug fix/ }));
    expect(screen.queryByText('Poster for the fair')).toBeNull();
    expect(screen.getByText(/Showing 1 of 2 commissions/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    type(screen.getByLabelText('Search the board'), 'zebra');
    expect(screen.getAllByText('Nothing matches.')).toHaveLength(3);
  });

  it('lets a visitor read but not act', async () => {
    board([base], { signedIn: false });
    render(<BountiesPage />);
    const n = await openCard();
    expect(within(n).getByText('Sign in to pick this up or ask a question.')).toBeTruthy();
    expect(within(n).queryByRole('button', { name: 'Claim it' })).toBeNull();
    await room('Post a commission');
    expect(screen.getByText('Sign in to post a commission.')).toBeTruthy();
    await room('My commissions');
    expect(screen.getByText('Sign in to see your commissions.')).toBeTruthy();
  });

  it('claims, asks and reports', async () => {
    board([{ ...base, questions: [said(), said({ id: 'q2', mine: true, body: 'Mine' })] }]);
    render(<BountiesPage />);
    const n = await openCard();
    type(within(n).getByLabelText(/A note to the poster/), 'I do posters');
    fireEvent.submit(within(n).getByRole('form', { name: 'Pick this up' }));
    expect(await screen.findByText(/It is yours/)).toBeTruthy();
    expect(calls('board-claim')).toEqual([{ id: 'c1', note: 'I do posters' }]);
    type(within(n).getByLabelText('Ask a question'), 'How big?');
    fireEvent.click(within(n).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(calls('board-say')).toEqual([{ id: 'c1', body: 'How big?' }]));
    await waitFor(() => expect((within(n).getByLabelText('Ask a question') as HTMLTextAreaElement).value).toBe(''));
    fireEvent.click(within(n).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls('board-unsay')).toEqual([{ id: 'c1', messageId: 'q2' }]));
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    fireEvent.click(within(n).getByRole('button', { name: 'Report this' }));
    type(within(n).getByLabelText('Tell us more'), 'It is an advert');
    fireEvent.submit(within(n).getByRole('form', { name: 'Report this' }));
    await waitFor(() => expect(calls('board-report')).toEqual([{ id: 'c1', category: 'spam', reason: 'It is an advert' }]));
  });

  it('keeps what was typed when the server refuses, and says why', async () => {
    board([base]); answers['board-claim'] = new Error('Ben picked this up first.');
    render(<BountiesPage />);
    const n = await openCard();
    type(within(n).getByLabelText(/A note to the poster/), 'I do posters');
    fireEvent.submit(within(n).getByRole('form', { name: 'Pick this up' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Ben picked this up first.');
    expect((within(n).getByLabelText(/A note to the poster/) as HTMLTextAreaElement).value).toBe('I do posters');
  });

  it('posts a notice with a file, and asks before posting the same thing twice', async () => {
    board([base]); render(<BountiesPage />);
    await room('Post a commission');
    fireEvent.click(screen.getByRole('button', { name: 'A logo or poster' }));
    expect((screen.getByLabelText(/^Milestones/) as HTMLTextAreaElement).value).toContain('Final files');
    type(screen.getByLabelText('What do you need?'), 'Poster for the fair');
    fireEvent.change(screen.getByLabelText('Add files'), { target: { files: [new File(['x'], 'ref.png', { type: 'image/png' }), new File(['x'], 'a.exe', { type: 'application/x-msdownload' })] } });
    expect(screen.getByRole('alert').textContent).toMatch(/Only PDFs and pictures/);
    answers['board-create'] = Object.assign(new Error('You already have this up.'), { code: 'duplicate' });
    fireEvent.submit(screen.getByRole('form', { name: 'Post a commission' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Post it anyway' }));
    delete answers['board-create'];
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    fireEvent.submit(screen.getByRole('form', { name: 'Post a commission' }));
    expect(await screen.findByText(/Pinned to the board/)).toBeTruthy();
    const last = calls('board-create').at(-1);
    expect(last).toMatchObject({ kind: 'design', mediaIds: ['m1'], confirmDuplicate: true, steps: ['Two or three rough ideas', 'One finished version', 'Final files'] });
    expect(Object.keys(last).some((k) => /reward|amount|price|pay|stake/i.test(k))).toBe(false);
    expect(await screen.findByRole('article')).toBeTruthy();
  });

  it('starts a notice from a published advisory, and says when there are none to show', async () => {
    board([]); render(<BountiesPage />);
    await room('Post a commission');
    answers['github-advisories'] = new Error('github unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'See the latest' }));
    expect(await screen.findByText(/GitHub could not be reached/)).toBeTruthy();
    answers['github-advisories'] = { items: [{ ghsa_id: 'GHSA-1', summary: 'Parser hangs', severity: 'high', html_url: 'https://github.com/advisories/GHSA-1', published_at: at }] };
    fireEvent.click(screen.getByRole('button', { name: 'See the latest' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for a fix for Parser hangs' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Post a commission' }));
    await waitFor(() => expect(calls('board-create')[0]).toMatchObject({ kind: 'security', advisory: { id: 'GHSA-1', url: 'https://github.com/advisories/GHSA-1', publishedAt: at } }));
  });

  it('gives the worker what they need: steps, handing in, a way out, Projects and Calendar', async () => {
    board([{ ...base, role: 'worker', status: 'claimed', worker: 'Me', claimedAt: at, kind: 'bug' }]); answers['board-send-to-projects'] = { task: { ref: 'COMM-1' } };
    render(<BountiesPage />);
    const n = await openCard(), idle = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    fireEvent.click(within(n).getByRole('button', { name: 'It is ready' }));
    await waitFor(() => expect(calls('board-milestone-set')).toEqual([{ id: 'c1', milestoneId: 's1', status: 'ready' }])); await idle();
    type(within(n).getByLabelText('What you did'), 'Fixed it, with a test'); type(within(n).getByLabelText(/^Commit/), 'abcdef1');
    fireEvent.submit(within(n).getByRole('form', { name: 'Hand in work' }));
    await waitFor(() => expect(calls('board-submit')).toEqual([{ id: 'c1', summary: 'Fixed it, with a test', link: '', commit: 'abcdef1', mediaIds: [] }])); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Add to Projects' })); expect(await screen.findByText(/Added to Projects as COMM-1/)).toBeTruthy(); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Add to Calendar' })); await waitFor(() => expect(calls('board-to-calendar')).toHaveLength(1)); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'We disagree about something' }));
    type(within(n).getByLabelText(/^What happened/), 'The brief changed after I started');
    fireEvent.submit(within(n).getByRole('form', { name: 'Open a disagreement' })); await waitFor(() => expect(calls('board-dispute-open')).toHaveLength(1)); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Give it back' })); expect(calls('board-release')).toHaveLength(0);
    fireEvent.click(within(n).getByRole('button', { name: 'Yes, give it back' })); await waitFor(() => expect(calls('board-release')).toHaveLength(1));
  });

  it('lets the poster answer the work, choose who, invite and change the notice', async () => {
    board([{ ...base, role: 'poster', status: 'in_review', worker: 'Ben', versions: 1, work: [work()] }, { ...base, id: 'c2', title: 'Fix my fence', role: 'poster', pick: 'ask', invited: ['Dan'], asks: [{ id: 'a1', name: 'Cat', note: 'I build fences', finished: 2, at }] }]);
    render(<BountiesPage />);
    let n = await openCard(); const idle = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    expect((within(n).getByRole('button', { name: 'Ask for changes' }) as HTMLButtonElement).disabled).toBe(true);
    type(within(n).getByLabelText(/^Your answer/), 'Bigger date please');
    fireEvent.click(within(n).getByRole('button', { name: 'Ask for changes' }));
    await waitFor(() => expect(calls('board-review')).toEqual([{ id: 'c1', workId: 'w1', decision: 'changes', words: 'Bigger date please' }])); await idle();
    n = await openCard(/Fix my fence/);
    fireEvent.click(within(n).getByRole('button', { name: 'Choose Cat' })); await waitFor(() => expect(calls('board-choose')).toEqual([{ id: 'c2', askId: 'a1' }])); await idle();
    type(within(n).getByLabelText('Username to invite'), 'eve'); fireEvent.submit(within(n).getByRole('form', { name: 'Invite someone' })); await waitFor(() => expect(calls('board-invite')).toEqual([{ id: 'c2', invite: 'eve' }])); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Take Dan off the list' })); await waitFor(() => expect(calls('board-uninvite')).toEqual([{ id: 'c2', name: 'Dan' }])); await idle();
    type(within(n).getByLabelText('New milestone'), 'Posts in'); fireEvent.submit(within(n).getByRole('form', { name: 'Add a milestone' })); await waitFor(() => expect(calls('board-milestone-add')).toEqual([{ id: 'c2', title: 'Posts in' }])); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Change this' })); type(within(n).getByLabelText('What do you need?'), 'Fix my gate'); fireEvent.submit(within(n).getByRole('form', { name: 'Change this commission' }));
    await waitFor(() => expect(calls('board-update')[0]).toMatchObject({ id: 'c2', title: 'Fix my gate', links: ['https://example.com/a'] })); await idle();
    fireEvent.click(within(n).getByRole('button', { name: 'Take it down' })); fireEvent.click(within(n).getByRole('button', { name: 'Yes, take it down' })); await waitFor(() => expect(calls('board-cancel')).toHaveLength(1));
  });

  it('settles a disagreement only by agreeing to the other person’s offer', async () => {
    board([{ ...base, role: 'worker', status: 'claimed', worker: 'Me', disputed: true, disputes: [dispute()] }]);
    render(<BountiesPage />);
    await room('Disputes'); fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const n = await screen.findByRole('article'), d = within(n).getByRole('region', { name: 'Disagreement' });
    expect(within(n).queryByRole('form', { name: 'Hand in work' })).toBeNull();
    fireEvent.click(within(d).getByRole('button', { name: 'Offer something else' }));
    type(within(d).getByLabelText('What you would both agree to'), 'We stop here'); type(within(d).getByLabelText('Then'), 'close');
    fireEvent.submit(within(d).getByRole('form', { name: 'Offer a way to settle' })); await waitFor(() => expect(calls('board-dispute-offer')).toEqual([{ id: 'c1', words: 'We stop here', then: 'close' }])); await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    fireEvent.click(within(d).getByRole('button', { name: 'Agree to this' })); await waitFor(() => expect(calls('board-dispute-agree')).toHaveLength(1));
  });

  it('confirms a milestone, shows finished work, saves a spreadsheet and posts something again', async () => {
    board([{ ...base, role: 'poster', status: 'claimed', worker: 'Ben', steps: [{ id: 's1', title: 'Two sketches', status: 'ready' }] }, { ...base, id: 'c3', title: 'Old logo', role: 'poster', status: 'finished', worker: 'Ben', thanks: 'Lovely', finishedAt: at, versions: 1, work: [work({ status: 'accepted' })] }]);
    render(<BountiesPage />);
    await room('Milestones'); fireEvent.click(screen.getByRole('button', { name: 'Confirm' })); await waitFor(() => expect(calls('board-milestone-set')[0]).toEqual({ id: 'c1', milestoneId: 's1', status: 'confirmed' }));
    await room('Finished'); expect(screen.getByText('Lovely')).toBeTruthy();
    await room('My commissions'); fireEvent.click(screen.getByRole('button', { name: 'Save all as a spreadsheet' })); expect(saveFile.mock.calls[0][1]).toHaveLength(3);
    const n = await openCard(/Old logo/); fireEvent.click(within(n).getByRole('button', { name: 'Post it again' }));
    expect((screen.getByLabelText('What do you need?') as HTMLInputElement).value).toBe('Old logo');
  });

  it('opens the commission a notification points at, and says so if it is gone', async () => {
    board([base], { next: { id: 'c1', label: 'Look at this one' } }); query = 'commission=c1';
    const { unmount } = render(<BountiesPage />);
    expect((await screen.findByRole('article')).getAttribute('aria-label')).toBe('Poster for the fair');
    unmount(); query = 'commission=gone'; render(<BountiesPage />);
    expect(await screen.findByText('That commission is not on the board any more.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Look at this one' }));
    expect(await screen.findByRole('article')).toBeTruthy();
  });
});
