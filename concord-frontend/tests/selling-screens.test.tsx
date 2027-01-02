// The screens where people price and sell their work: what each sale pays is the real quote, what is
// sent is what was typed, a refusal is shown in words, and nothing says it worked before the server did.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.hoisted(() => vi.fn());
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun, api: { ...http, put: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/film-studios/FsDistributionPanel', () => ({ FsDistributionPanel: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: ({ content }: { content: string }) => <pre data-testid="save">{content}</pre> }));
vi.mock('@/components/marketplace/ListingVerificationBadge', () => ({ ListingVerificationBadge: () => null }));
const creator = vi.hoisted(() => ({ listings: [] as unknown[], refreshListings: vi.fn(), refreshDashboard: vi.fn(), refreshWithdrawal: vi.fn() }));
vi.mock('@/components/creator/CreatorProvider', () => ({ useCreator: () => creator }));

import { PublishDesk } from '@/components/animation/table/PublishDesk';
import { CouncilVoices } from '@/components/council/CouncilVoices';
import { ListingsPanel } from '@/components/creator/ListingsPanel';
import { StudioDesk, Teaching } from '@/components/education/reading/Studio';
import { ReleaseDesk } from '@/components/film-studios/office/ReleaseDesk';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
const no = (error: string) => Promise.resolve({ data: { ok: false, error } });
/** lensRun is called with (domain, action, input) or with one object; both come out the same here. */
const parts = (c: unknown[]) => (typeof c[0] === 'object' ? [(c[0] as { action: string }).action, (c[0] as { input: unknown }).input] : [c[1], c[2]]) as [string, Record<string, unknown>];
const calls = (action: string) => lensRun.mock.calls.map(parts).filter(([a]) => a === action).map(([, i]) => i);
const serve = (h: (action: string, input: Record<string, unknown>) => unknown) => lensRun.mockImplementation((...c: unknown[]) => h(...parts(c)) ?? ok({}));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const uploads = (id: string | null) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: !!id, status: id ? 200 : 413, json: async () => ({ id }) })));

beforeEach(() => {
  lensRun.mockReset(); http.get.mockReset(); http.post.mockReset(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  for (const f of [creator.refreshListings, creator.refreshDashboard, creator.refreshWithdrawal]) f.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
});

describe('publishing an animation', () => {
  const anim = { id: 'a1', title: 'Bounce', width: 32, height: 18, fps: 12, background: '#fff', frames: [{ id: 'f1', exposure: 1, layers: [] }] } as never;
  const out = { id: 'r1', title: 'Old one', runtimeSec: 6, priceCC: 2, buyers: 3, status: 'published' };

  it('shows what each sale pays, sends the poster, and lists what is out', async () => {
    uploads('img_1'); serve((a) => (a === 'anim-release-list' ? ok({ releases: [out] }) : a === 'anim-release-create' ? ok({ release: { title: 'Bounce' } }) : undefined));
    const open = vi.fn();
    const { container } = render(<PublishDesk anim={anim} mediaId="m1" runtimeSec={6} openDrawing={0} onOpenScreening={open} />);
    fireEvent.click(await screen.findByText('Old one')); expect(open).toHaveBeenCalledWith('r1'); expect(screen.getByText(/2 CC · 3 bought/)).toBeTruthy();
    fireEvent.click(screen.getByText('Sell it')); type(screen.getByLabelText('Price in CC'), '10');
    expect(screen.getByText(/Each sale: 9\.60 CC to you before citation royalties/)).toBeTruthy();
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'p.png', { type: 'image/png' })] } });
    expect(await screen.findByAltText('Poster')).toBeTruthy();
    fireEvent.click(screen.getByTestId('lt-publish-go'));
    expect(await screen.findByText('“Bounce” is out at 10 CC.')).toBeTruthy(); expect(calls('anim-release-create')[0]).toMatchObject({ priceCC: 10, previewSec: 3, posterMediaId: 'img_1' });
  });
  it('turns down a wrong poster, says a poster was too big, and passes on a refusal', async () => {
    uploads(null); serve((a) => (a === 'anim-release-create' ? no('That render is too short.') : undefined));
    const { container } = render(<PublishDesk anim={anim} mediaId="m1" runtimeSec={6} openDrawing={0} />);
    const pick = (f: File) => fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [f] } });
    pick(new File(['x'], 'p.gif', { type: 'image/gif' })); expect(await screen.findByText('The poster must be PNG, JPEG or WebP.')).toBeTruthy(); expect(fetch).not.toHaveBeenCalled();
    pick(new File(['x'], 'p.png', { type: 'image/png' })); expect(await screen.findByText('That file is too large for one upload.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('lt-publish-go')); expect((await screen.findByRole('alert')).textContent).toBe('That render is too short.');
  });
  it('takes one down only after a yes, and says so when it stays up', async () => {
    serve((a) => (a === 'anim-release-list' ? ok({ releases: [out] }) : a === 'anim-release-withdraw' ? no('Try later.') : undefined));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<PublishDesk anim={anim} mediaId="m1" runtimeSec={6} openDrawing={0} />);
    fireEvent.click(await screen.findByText('Take it down')); expect(calls('anim-release-withdraw')).toHaveLength(0);
    ask.mockReturnValue(true); fireEvent.click(screen.getByText('Take it down')); expect(await screen.findByText('Try later.')).toBeTruthy(); expect(calls('anim-release-withdraw')).toEqual([{ id: 'r1' }]);
  });
});

describe('releasing a film', () => {
  const out = { id: 'r1', title: 'Low Tide', runtimeSec: 612, priceCC: 3, buyers: 2, status: 'published' };
  const shelf = (more: (a: string) => unknown = () => undefined) => serve((a) => more(a) ?? (a === 'film-release-list' ? ok({ releases: [out] }) : a === 'media-list' ? ok({ media: [{ id: 'v1', kind: 'video', name: 'Cut 3', platformMediaId: 'p', durationSec: 612 }] }) : undefined));

  it('changes a price only to a real, different one, and puts it back when refused', async () => {
    shelf((a) => (a === 'film-release-update' ? no('Not while it is on sale.') : undefined)); render(<ReleaseDesk projectId="p1" />);
    const price = await screen.findByLabelText('Price of Low Tide');
    for (const v of ['0.1', '3', 'x']) fireEvent.blur(price, { target: { value: v } });
    expect(calls('film-release-update')).toHaveLength(0);
    fireEvent.blur(price, { target: { value: '5' } }); expect(await screen.findByText('Not while it is on sale.')).toBeTruthy();
    expect(calls('film-release-update')).toEqual([{ id: 'r1', priceCC: 5 }]); await waitFor(() => expect(screen.getByText(/3(\.00)? CC · 2 bought/)).toBeTruthy());
  });
  it('withdraws after a yes, opens the cinema, and adds a poster', async () => {
    uploads('img_2'); shelf(); vi.spyOn(window, 'confirm').mockReturnValue(true); const open = vi.fn(); render(<ReleaseDesk projectId="p1" onOpenCinema={open} />);
    fireEvent.click(await screen.findByText('Low Tide')); expect(open).toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByText('Withdraw')); await waitFor(() => expect(calls('film-release-withdraw')).toEqual([{ id: 'r1' }]));
    fireEvent.change(screen.getByTestId('fo-poster-input'), { target: { files: [new File(['x'], 'p.png', { type: 'image/png' })] } }); expect(await screen.findByLabelText('Change the poster')).toBeTruthy();
  });
});

describe('the council voices', () => {
  const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CouncilVoices /></QueryClientProvider>);
  it('sends the proposal and shows each verdict the server gave', async () => {
    http.get.mockResolvedValue({ data: { voices: [{ id: 'skeptic', weight: 2 }, { id: 'builder' }] } });
    http.post.mockResolvedValue({ data: { verdicts: [{ voice: 'skeptic', vote: 'no', score: -0.8, rationale: 'Too soon.' }, { voice: 'builder', vote: 'yes', score: 0.9 }], consensus: 'reject', weightedScore: -0.23 } });
    show(); expect(await screen.findByText('Seated voices (2)')).toBeTruthy(); expect(screen.getByText('skeptic ×2')).toBeTruthy();
    const go = screen.getByText('Convene council').closest('button')!; expect(go.disabled).toBe(true);
    type(screen.getByLabelText(/Proposal to evaluate/), '  Lower the fee  '); fireEvent.click(go);
    expect(await screen.findByText('Too soon.')).toBeTruthy(); expect(http.post).toHaveBeenCalledWith('/api/council/voices/evaluate', { proposal: 'Lower the fee' });
    expect(screen.getByText('reject (-0.23)')).toBeTruthy(); expect(screen.getByText('yes (0.90)')).toBeTruthy(); expect(screen.getByTestId('save').textContent).toContain('Consensus: reject (score -0.23)');
  });
  it('shows no verdict when nobody answered', async () => {
    http.get.mockResolvedValue({ data: {} }); show(); await waitFor(() => expect(screen.queryByText('Convening…')).toBeNull()); expect(screen.queryByText('Verdicts')).toBeNull(); expect(screen.queryByText(/Seated voices/)).toBeNull();
  });
});

describe('your listings', () => {
  const one = { id: 'd1', title: 'Lamp, big', price: 4, status: 'active', downloads: 2, listedAt: '2026-12-01', sourceDtuId: 'd1' }, two = { id: 'd2', title: 'Chair', price: 9, status: 'withdrawn', downloads: 5, listedAt: '2026-12-09', totalEarnings: 41, tierPrices: { usage: 5, remix: 15, commercial: 60 } };
  const names = () => screen.getAllByText('edit').map((b) => b.parentElement!.querySelector('.truncate')!.textContent);

  it('sorts, filters and searches', () => {
    creator.listings = [one, two]; render(<ListingsPanel />); const [filter, sort] = screen.getAllByRole('combobox');
    expect(names()).toEqual(['Chair', 'Lamp, big']);
    type(filter, 'active'); expect(names()).toEqual(['Lamp, big']); type(filter, 'all');
    for (const s of ['price-desc', 'downloads', 'earnings']) { type(sort, s); expect(names()).toEqual(['Chair', 'Lamp, big']); }
    type(screen.getByPlaceholderText('Filter by title or id…'), 'lamp'); expect(names()).toEqual(['Lamp, big']); expect(screen.getByText('(1 of 2)')).toBeTruthy();
    type(screen.getByPlaceholderText('Filter by title or id…'), 'zzz'); expect(screen.getByText('No listings match.')).toBeTruthy();
  });
  it('edits a price with tiers, withdraws and lists again', async () => {
    creator.listings = [one, two]; serve(() => undefined); render(<ListingsPanel />);
    fireEvent.click(screen.getAllByText('edit')[0]); type(screen.getByPlaceholderText('price'), '12'); type(screen.getByPlaceholderText('remix'), '20'); fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(calls('updateListing')).toEqual([{ dtuId: 'd2', price: 12, title: 'Chair', tierPrices: { usage: 5, remix: 20, commercial: 60 } }]));
    fireEvent.click(screen.getByText('withdraw')); await waitFor(() => expect(calls('unlist')).toEqual([{ dtuId: 'd1' }]));
    fireEvent.click(screen.getByText('re-list')); await waitFor(() => expect(calls('relist')).toEqual([{ dtuId: 'd2' }])); await waitFor(() => expect(creator.refreshListings).toHaveBeenCalledTimes(3));
  });
  it('lists something new, and shows why when it is refused', async () => {
    creator.listings = [one]; let answer: unknown = no('You can only list your own work.');
    serve((a) => (a === 'list' ? answer : undefined)); lensRun.mockImplementation((d: string, a: string) => (d === 'dtu' ? ok({ dtus: [{ id: 'd1', title: 'Lamp' }, { id: 'd7', title: 'Table' }, { id: 'd8', title: 'Shared', scope: 'global' }] }) : a === 'list' ? answer : ok({})));
    render(<ListingsPanel />); fireEvent.click(screen.getByText('List a DTU for sale'));
    expect(await screen.findByText('Table')).toBeTruthy(); expect(screen.queryByText('Shared')).toBeNull(); expect(screen.queryByRole('option', { name: 'Lamp' })).toBeNull();
    type(screen.getByPlaceholderText('Price (CC)'), '-2'); fireEvent.click(screen.getByText('List it')); expect(screen.getByRole('alert').textContent).toMatch(/valid price/);
    type(screen.getByPlaceholderText('Price (CC)'), '6'); fireEvent.click(screen.getByText('List it')); await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You can only list your own work.')); expect(creator.refreshListings).not.toHaveBeenCalled();
    answer = ok({}); fireEvent.click(screen.getByText('List it')); await waitFor(() => expect(creator.refreshListings).toHaveBeenCalled()); expect(lensRun).toHaveBeenLastCalledWith('marketplace', 'list', { dtuId: 'd7', price: 6 });
  });
  it('exports every listing, with commas kept inside quotes', async () => {
    creator.listings = [one, two]; let saved: Blob | undefined; URL.createObjectURL = vi.fn((b: Blob) => { saved = b; return 'blob:x'; }) as never; vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ListingsPanel />); fireEvent.click(screen.getByText('CSV ↓'));
    const text = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(saved!); });
    expect(text.split('\n')).toEqual(['id,title,status,price,downloads,totalEarnings,listedAt', 'd1,"Lamp, big",active,4,2,8,2026-12-01', 'd2,Chair,withdrawn,9,5,41,2026-12-09']);
  });
});

describe('writing a course', () => {
  const course = { id: 'c1', title: 'Knots', summary: '', description: 'Tie things.', category: 'craft', level: 'beginner', priceCC: 0, lessons: 2, learners: 4, rating: 4.5, status: 'draft', outcomes: ['Tie a bowline'] };
  const lesson = (id: string, title: string) => ({ id, title, body: '# Hello', video: null, check: null, durationMin: 5, kind: 'reading', preview: false });
  const desk = (more: (a: string, i: Record<string, unknown>) => unknown = () => undefined, c = course) => {
    const toast = vi.fn(); serve((a, i) => more(a, i) ?? (a === 'rr-studio' ? ok({ course: c, lessons: [lesson('l1', 'Bowline'), lesson('l2', 'Hitch')] }) : undefined));
    render(<StudioDesk id="c1" onBack={vi.fn()} onPreview={vi.fn()} onToast={toast} />); return toast;
  };

  it('lists your courses and starts a new one', async () => {
    serve((a) => (a === 'rr-my-learning' ? ok({ teaching: [course] }) : a === 'rr-course-save' ? ok({ course: { id: 'c9' } }) : undefined)); const go = vi.fn(); render(<Teaching onStudio={go} onToast={vi.fn()} />);
    expect((await screen.findByTestId('rr-teach-c1')).textContent).toContain('2 lessons · 4 learners · ★ 4.5 · free');
    type(screen.getByTestId('rr-new-course'), ' Sails '); fireEvent.click(screen.getByText('Start writing')); await waitFor(() => expect(go).toHaveBeenCalledWith('c9')); expect(calls('rr-course-save')).toEqual([{ title: 'Sails' }]);
  });
  it('asks a signed-out person to sign in', async () => { serve(() => no('auth_required')); render(<Teaching onStudio={vi.fn()} onToast={vi.fn()} />); expect(await screen.findByText('Sign in to teach.')).toBeTruthy(); });
  it('says what a sale pays and saves the title page', async () => {
    const toast = desk(); fireEvent.click(await screen.findByTestId('rr-pane-page')); expect(screen.getByText('Free: anyone can enroll.')).toBeTruthy();
    type(screen.getByTestId('rr-price'), '10'); expect(screen.getByText(/you keep 9\.60 CC of each sale before citation royalties \(4% marketplace fee\)/)).toBeTruthy();
    fireEvent.click(screen.getByText('Save title page')); await waitFor(() => expect(toast).toHaveBeenCalledWith('Saved.')); expect(calls('rr-course-save')[0]).toMatchObject({ id: 'c1', priceCC: 10, outcomes: ['Tie a bowline'] });
  });
  it('publishes, and passes on a refusal', async () => {
    let answer: unknown = no('Add a lesson first.'); const toast = desk((a) => (a === 'rr-publish' ? answer : undefined));
    fireEvent.click(await screen.findByTestId('rr-publish')); await waitFor(() => expect(toast).toHaveBeenCalledWith('Add a lesson first.'));
    answer = ok({}); fireEvent.click(screen.getByTestId('rr-publish')); await waitFor(() => expect(toast).toHaveBeenLastCalledWith('On the shelf, free.'));
  });
  it('moves a lesson, and writes one with a check of every kind', async () => {
    const toast = desk((a) => (a === 'rr-lesson-save' ? ok({ lesson: { id: 'l2' } }) : undefined));
    fireEvent.click((await screen.findAllByLabelText('Move down'))[0]); await waitFor(() => expect(calls('rr-lesson-move')).toEqual([{ courseId: 'c1', lessonId: 'l1', toIndex: 1 }]));
    fireEvent.click(screen.getByTestId('rr-add-lesson')); type(screen.getByLabelText('Lesson title'), 'Quiz'); type(screen.getByLabelText('Reading'), 'Read **this**.');
    fireEvent.click(screen.getByText('Preview')); expect(screen.getByText('this').tagName).toBe('STRONG');
    fireEvent.click(screen.getByLabelText(/^Link/)); type(screen.getByLabelText('Video link'), 'https://vimeo.com/1');
    for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByTestId('rr-add-question'));
    const q = (n: number) => within(screen.getByTestId(`rr-builder-q-${n}`));
    type(q(1).getByLabelText('Option 1'), 'A'); type(q(1).getByLabelText('Option 2'), 'B'); fireEvent.click(q(1).getByText('Add an option')); fireEvent.click(q(1).getByLabelText('Option 3 is right')); fireEvent.click(q(1).getAllByLabelText('Remove option')[0]); type(q(1).getByLabelText('Option 2'), 'C');
    type(q(2).getByLabelText('Question type'), 'multi'); type(q(2).getByLabelText('Option 1'), 'X'); type(q(2).getByLabelText('Option 2'), 'Y'); fireEvent.click(q(2).getByLabelText('Option 1 is right')); fireEvent.click(q(2).getByLabelText('Option 2 is right')); fireEvent.click(q(2).getByLabelText('Option 1 is right'));
    type(q(3).getByLabelText('Question type'), 'numeric'); type(q(3).getByLabelText('Answer'), '12'); type(q(3).getByLabelText('± tolerance'), '0.5');
    type(q(4).getByLabelText('Question type'), 'text'); type(q(4).getByLabelText('Accepted answers'), 'rope, line');
    type(screen.getByLabelText('Pass mark'), '80'); fireEvent.click(screen.getByTestId('rr-save-lesson')); await waitFor(() => expect(toast).toHaveBeenCalledWith('Lesson saved.'));
    const sent = calls('rr-lesson-save')[0] as { video: unknown; check: { passMark: number; questions: Record<string, unknown>[] } };
    expect(sent).toMatchObject({ courseId: 'c1', title: 'Quiz', video: { url: 'https://vimeo.com/1' }, check: { passMark: 0.8 } });
    expect(sent.check.questions.map((x) => [x.type, x.options, x.answer, x.tolerance])).toEqual([['choice', ['B', 'C'], 1, undefined], ['multi', ['X', 'Y'], [1], undefined], ['numeric', undefined, 12, 0.5], ['text', undefined, ['rope', 'line'], undefined]]);
  });
  it('shows why a lesson was not saved, and deletes one after a yes', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true); desk((a) => (a === 'rr-lesson-save' ? no('Too long.') : undefined));
    fireEvent.click(await screen.findByTestId('rr-edit-lesson-1')); fireEvent.click(screen.getByTestId('rr-save-lesson')); expect((await screen.findByRole('alert')).textContent).toBe('Too long.');
    fireEvent.click(screen.getByText('Delete lesson')); await waitFor(() => expect(calls('rr-lesson-delete')).toEqual([{ courseId: 'c1', lessonId: 'l1' }]));
  });
  it('shows how learners are doing', async () => {
    desk((a) => (a === 'rr-learners' ? ok({ learners: 4, revenueCC: 19.2, certificates: 1, reviews: 2, rating: 4.5, lessons: [{ id: 'l1', title: 'Bowline', opened: 4, done: 2, check: { attempts: 5, passRate: 40, avgScore: 61 } }], people: [{ name: 'Mia', done: 2, total: 2, enrolledAt: 1 }] }) : undefined));
    fireEvent.click(await screen.findByTestId('rr-pane-learners')); expect((await screen.findByTestId('rr-stat-earned')).textContent).toBe('19.20 CC'); expect(screen.getByText('40% of 5')).toBeTruthy(); expect(screen.getByText(/2\/2 ✓/)).toBeTruthy();
  });
});
