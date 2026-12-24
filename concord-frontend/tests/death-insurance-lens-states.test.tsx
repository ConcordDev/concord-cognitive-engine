/** Death Insurance, the Sealed Envelope: loading, trouble, empty, and the work itself with the server's real shapes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act as settle, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';

const lensRun = vi.fn(), keepFile = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/keep-file', () => ({ FILE_TYPES: ['application/pdf', 'image/png'], keepFile: (...a: unknown[]) => keepFile(...a) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
import DeathInsurancePage from '@/app/lenses/death-insurance/page';

const at = '2026-12-20T15:00:00.000Z';
const rosa = { id: 'p1', name: 'Rosa', group: 'Family', contact: '555 0100', checked: false, onConcord: false, username: null };
const deed = { id: 'd1', title: 'House deed', where: 'Blue box', url: 'https://www.example.com/deed', gathered: true, from: null, file: { name: 'deed.pdf', mime: 'application/pdf', size: 3, url: '/f1' } };
const bank = { id: 'd2', title: 'Bank accounts', where: null, url: null, gathered: false, from: null, file: null };
const letter = { id: 'l1', title: 'For Rosa', to: ['p1'], sealedAt: at, versions: 2, length: 9 };
const keeper = { id: 'k1', name: 'Ben', relationship: 'Brother', status: 'accepted', askedAt: at, answeredAt: at };
const claim = { status: 'waiting', at, by: 'Ben', note: 'On Sunday', agreed: ['Ben'], needed: 1, opensAt: '2027-01-07T15:00:00.000Z', openedAt: null, accountUsedAt: null };
const empty = { id: 'e1', people: [], documents: [], letters: [], keepers: [], need: 'all', waitDays: 30, claim: null, review: null, inCalendar: false, next: { room: 'people', text: 'Add the people this is for' }, history: [], updatedAt: at };
const full = { ...empty, people: [rosa], documents: [deed, bank], letters: [letter], keepers: [keeper], next: null, history: [{ text: 'sealed “For Rosa”', name: 'You', at }] };
const other = { envelopeId: 'e9', owner: 'Ann', keeper: { status: 'accepted', relationship: 'Sister' }, waitDays: 30, claim: null, youSaidSo: false, opened: false, letters: [], people: [], documents: [] };
const data = (envelope: object = full, over = {}) => ({ envelope, others: [], lettersReady: true, email: true, waits: [14, 30, 60, 90], ...over });
let answers: Record<string, unknown>;
const calls = (a: string) => lensRun.mock.calls.map((c) => c[0]).filter((c) => c.action === `envelope-${a}`).map((c) => c.input);
beforeEach(() => {
  lensRun.mockReset(); keepFile.mockReset(); answers = { get: data() };
  lensRun.mockImplementation(async ({ action }: { action: string }) => { const a = answers[action.replace('envelope-', '')] ?? answers.get; return a instanceof Error ? { data: { ok: false, error: a.message } } : { data: { ok: true, result: a } }; });
  keepFile.mockImplementation(async (_f: File, _t: string, hand: (id: string) => Promise<unknown>) => hand('m1'));
});
const open = async (room?: string) => { render(<DeathInsurancePage />); const nav = await screen.findByRole('navigation', { name: 'Rooms' }); if (room) fireEvent.click(within(nav).getByRole('button', { name: new RegExp(`^${room}`) })); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const says = async (words: RegExp) => expect((await screen.findByText(words)).textContent).toMatch(words);

describe('the Sealed Envelope', () => {
  it('says it is opening, then says plainly when it cannot, and tries again', async () => {
    answers.get = new Error('Nobody answered.');
    render(<DeathInsurancePage />);
    expect(screen.getByRole('status').textContent).toBe('Opening your envelope');
    expect((await screen.findByRole('alert')).textContent).toContain('Nobody answered.');
    answers.get = data(empty); press('Try again');
    expect(await screen.findByText('For the people I leave behind')).toBeTruthy();
    expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'insurance', inlineError: true });
  });

  it('starts empty and points at the first thing to do', async () => {
    answers.get = data(empty); await open();
    expect(screen.getByText('Nobody added yet')).toBeTruthy(); expect(screen.getByText('Nothing is sealed yet')).toBeTruthy();
    expect(screen.getByText('You have no keeper yet, so nothing can open it.')).toBeTruthy();
    press('Add the people this is for'); expect(screen.getByRole('form', { name: 'Add a person' })).toBeTruthy();
  });

  it('shows what is inside and how it opens, and never a price', async () => {
    const { container } = render(<DeathInsurancePage />);
    expect(await screen.findByText('1 of 2 gathered')).toBeTruthy(); expect(screen.getByText('Ben says you have died')).toBeTruthy(); expect(screen.getByText('30 days pass')).toBeTruthy();
    expect(container.querySelector('svg filter')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$|premium|payout|quote/i);
    fireEvent.pointerMove(window, { clientX: 5, clientY: 5 });
    fireEvent.click(within(screen.getByRole('region', { name: 'Your envelope' })).getByRole('button', { name: /^Documents/ })); expect(screen.getByRole('form', { name: 'List a paper' })).toBeTruthy();
  });

  it('adds, changes, checks and removes a person', async () => {
    await open('Beneficiaries');
    const f = within(screen.getByRole('form', { name: 'Add a person' }));
    type(f.getByLabelText('Name'), 'Cat'); type(f.getByLabelText('Group'), 'Friends'); type(f.getByLabelText(/How to reach/), 'cat@home.test'); type(f.getByLabelText(/Concord username/), 'cat');
    fireEvent.submit(screen.getByRole('form', { name: 'Add a person' })); await says(/Cat is on your list/);
    expect(calls('person-add')).toEqual([{ name: 'Cat', group: 'Friends', contact: 'cat@home.test', username: 'cat' }]);
    fireEvent.click(screen.getByLabelText('Details checked')); await waitFor(() => expect(calls('person-update')).toEqual([{ id: 'p1', checked: true }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change Rosa' })).toBeTruthy()); press('Change Rosa'); press('Never mind'); press('Change Rosa');
    type(within(screen.getByRole('form', { name: 'Change Rosa' })).getByLabelText(/How to reach/), '555 0199'); fireEvent.submit(screen.getByRole('form', { name: 'Change Rosa' })); await says(/Rosa is up to date/);
    press('Remove'); press('Never mind'); press('Remove'); press('Remove Rosa'); await says(/Rosa is off your list/);
  });

  it('lists papers, keeps a copy, and brings in what other apps have', async () => {
    await open('Documents');
    expect(screen.getByText('Say where it is kept')).toBeTruthy(); expect(screen.getByRole('link', { name: 'deed.pdf' }).getAttribute('href')).toBe('/f1'); expect(screen.getByRole('link', { name: 'example.com/deed' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Often needed' })).queryByText('Bank accounts')).toBeNull();
    press('Pension'); await says(/“Pension” is on your list/);
    const f = screen.getByRole('form', { name: 'List a paper' }); type(within(f).getByLabelText('What it is'), 'Lease'); type(within(f).getByLabelText(/Where it is kept/), 'Desk'); type(within(f).getByLabelText(/Web address/), 'https://a.test');
    fireEvent.change(f.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'lease.pdf', { type: 'application/pdf' })] } }); fireEvent.submit(f); await says(/“Lease” is on your list/);
    expect(calls('document-add')[1]).toEqual({ title: 'Lease', where: 'Desk', url: 'https://a.test', mediaId: 'm1' });
    fireEvent.click(screen.getByLabelText('Gathered: Bank accounts')); await waitFor(() => expect(calls('document-update')).toEqual([{ id: 'd2', gathered: true }]));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Bring them in' }) as HTMLButtonElement).disabled).toBe(false));
    answers['bring-in'] = { ...data(), added: 0, found: 0 }; press('Bring them in'); await says(/no policies in Insurance/);
    answers['bring-in'] = { ...data(), added: 1, found: 1 }; press('Bring them in'); await says(/Your policies and will are on the list/);
    press('Change House deed'); fireEvent.submit(screen.getByRole('form', { name: 'Change House deed' })); await says(/“House deed” is up to date/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]); press('Remove it and its file'); await says(/“House deed” is off your list/);
  });

  it('seals a letter only when the server has it, then shows it sealed', async () => {
    answers['letter-save'] = new Error('Letters are not switched on yet, so nothing was saved.'); await open('Wishes'); press('Write a letter');
    const f = () => screen.getByRole('form', { name: 'Letter' });
    type(within(f()).getByLabelText('Name this letter'), 'For Rosa'); fireEvent.click(within(f()).getByLabelText('Rosa')); type(within(f()).getByLabelText('Your words'), 'Hello');
    fireEvent.submit(f()); await says(/nothing was saved/); expect((within(f()).getByLabelText('Your words') as HTMLTextAreaElement).value).toBe('Hello'); expect(screen.queryByRole('region', { name: 'For Rosa is sealed' })).toBeNull();
    answers['letter-save'] = { ...data(), letterId: 'l1' }; fireEvent.submit(f());
    expect(within(await screen.findByRole('region', { name: 'For Rosa is sealed' })).getByText('Sealed for Rosa.')).toBeTruthy();
    expect(calls('letter-save')[1]).toEqual({ title: 'For Rosa', text: 'Hello', to: ['p1'] });
    press('Write another'); expect((within(f()).getByLabelText('Your words') as HTMLTextAreaElement).value).toBe(''); press('Never mind');
  });

  it('opens a letter to read, change, look back at and throw away', async () => {
    answers['letter-open'] = { ...data(), letter: { id: 'l1', title: 'For Rosa', text: 'The piano is yours.', at } }; await open('Wishes');
    press('Read For Rosa'); expect(await screen.findByText('The piano is yours.')).toBeTruthy(); press('1'); await waitFor(() => expect(calls('letter-open')).toHaveLength(2)); expect(calls('letter-open')[1]).toEqual({ id: 'l1', version: 1 });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Latest' }) as HTMLButtonElement).disabled).toBe(false)); press('Latest'); await waitFor(() => expect(calls('letter-open')).toHaveLength(3));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Change For Rosa' }) as HTMLButtonElement).disabled).toBe(false)); press('Close'); press('Change For Rosa');
    expect(((await screen.findByLabelText('Your words')) as HTMLTextAreaElement).value).toBe('The piano is yours.'); press('Never mind');
    press('Throw away'); press('Throw it away for good'); await says(/“For Rosa” is gone/);
  });

  it('says so when letters are not switched on', async () => {
    answers.get = data({ ...full, letters: [] }, { lettersReady: false }); await open('Wishes');
    expect(screen.getByText(/not switched on yet/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Write a letter' })).toBeNull();
  });

  it('asks a keeper, sets the wait and the day, and saves a copy', async () => {
    answers.get = data({ ...full, keepers: [keeper, { ...keeper, id: 'k2', name: 'Dan', status: 'asked' }, { ...keeper, id: 'k3', name: 'Eve' }], review: '2027-06-01' });
    const url = vi.fn(() => 'blob:x'), off = vi.fn(); Object.assign(URL, { createObjectURL: url, revokeObjectURL: off }); const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await open('Keepers'); expect(screen.getByText('Brother, Has not answered yet')).toBeTruthy();
    const f = screen.getByRole('form', { name: 'Ask a keeper' }); type(within(f).getByLabelText('Their Concord username'), 'fay'); type(within(f).getByLabelText('Who they are to you'), 'Friend'); fireEvent.submit(f); await says(/They have been asked/); expect(calls('keeper-ask')).toEqual([{ username: 'fay', relationship: 'Friend' }]);
    type(screen.getByLabelText(/How long to wait/), '60'); await waitFor(() => expect(calls('plan-update')).toEqual([{ waitDays: 60 }])); await waitFor(() => expect((screen.getByLabelText('Who has to say so') as HTMLSelectElement).disabled).toBe(false)); type(screen.getByLabelText('Who has to say so'), 'one'); await waitFor(() => expect(calls('plan-update')).toHaveLength(2));
    type(screen.getByLabelText('Day'), '2027-07-01'); fireEvent.submit(screen.getByRole('form', { name: 'Review day' })); await says(/You will be reminded on/); press('Put it on Calendar'); await says(/It is on your calendar/);
    answers.export = { ...data(), filename: 'my-envelope.txt', content: 'words' }; fireEvent.click(screen.getByLabelText(/Put the letters in too/)); press('Save a copy'); await says(/A copy is in your downloads/); expect(calls('export')).toEqual([{ letters: true }]); expect(click).toHaveBeenCalled(); click.mockRestore();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]); press('Remove Ben'); await says(/Ben is no longer a keeper/);
  });

  it('puts “I am here” above everything when a keeper has spoken', async () => {
    answers.get = data({ ...full, claim }); await open('Documents');
    const alarm = screen.getByRole('alert', { name: 'Your keepers have spoken' }); expect(alarm.textContent).toMatch(/Ben told Concord that you have died/); expect(alarm.textContent).toMatch(/January 7, 2027/); expect(within(alarm).getByText('On Sunday')).toBeTruthy();
    answers['im-here'] = data(); press('I am here'); await says(/Good to have you here/); expect(screen.queryByRole('alert')).toBeNull();
  });
  it.each([['asking', /Another keeper still has to agree/], ['checking', /did not open/], ['opened', /closes it again/]])('explains itself while %s', async (status, words) => { answers.get = data({ ...full, claim: { ...claim, status } }); await open(); expect(screen.getByRole('alert').textContent).toMatch(words); });

  it('lets someone answer when they are asked to keep an envelope', async () => {
    answers.get = data(empty, { others: [{ ...other, keeper: { status: 'asked', relationship: 'Sister' } }] }); await open(); press('Someone’s envelope needs you');
    press('Yes, I will'); await says(/You are keeping Ann’s envelope/); press('No'); await waitFor(() => expect(calls('keeping-answer')).toEqual([{ envelopeId: 'e9', accept: true }, { envelopeId: 'e9', accept: false }]));
  });

  it('will not take “has died” without the person’s name', async () => {
    answers.get = data(empty, { others: [other] }); await open('Kept for others'); press('Ann has died');
    const send = screen.getByRole('button', { name: 'Tell Concord' }) as HTMLButtonElement; expect(send.disabled).toBe(true); type(screen.getByLabelText('Type Ann to be sure'), 'ann'); type(screen.getByLabelText(/Anything to add/), 'Sunday'); expect(send.disabled).toBe(false);
    fireEvent.submit(screen.getByRole('form', { name: 'Ann has died' })); await says(/We are sorry\.$/); expect(calls('claim')).toEqual([{ envelopeId: 'e9', confirm: true, note: 'Sunday' }]);
    press('Stop being a keeper'); press('Step down'); await waitFor(() => expect(calls('keeping-leave')).toEqual([{ envelopeId: 'e9' }]));
  });
  it('can be taken back, and a visit to the account explained', async () => {
    answers.get = data(empty, { others: [{ ...other, claim: { ...claim, status: 'checking', accountUsedAt: at }, youSaidSo: true }, { ...other, envelopeId: 'e8', owner: 'Gus', claim: { ...claim, status: 'asking', needed: 2 }, youSaidSo: true }] }); await open('Kept for others');
    expect(screen.getByText(/One more keeper has to say so too/)).toBeTruthy(); type(screen.getByLabelText('Who was using it'), 'Her daughter'); fireEvent.submit(screen.getByRole('form', { name: 'Who was using the account' })); await says(/waits seven more days\.$/);
    expect(calls('claim-explain')).toEqual([{ envelopeId: 'e9', words: 'Her daughter' }]); fireEvent.click(screen.getAllByRole('button', { name: 'I was wrong' })[0]); press(/Take it back, Ann/); await says(/Taken back/);
  });

  it('shows a keeper the open envelope and passes on a letter', async () => {
    answers.get = data(empty, { others: [{ ...other, opened: true, claim: { ...claim, status: 'opened' }, people: [rosa], documents: [deed, bank], letters: [{ id: 'l1', title: 'For Rosa', forYou: false, passTo: ['Rosa'], read: false }, { id: 'l2', title: 'For you', forYou: true, passTo: [], read: true }] }] });
    answers['letter-read'] = { letter: { id: 'l1', title: 'For Rosa', text: 'The piano is yours.', from: 'Ann' } }; const print = vi.fn(); window.print = print; await open('Kept for others');
    expect(screen.getByText('Please pass on to Rosa')).toBeTruthy(); expect(screen.getByText('555 0100')).toBeTruthy(); expect(screen.getByText('Ann had not found this one yet')).toBeTruthy();
    press('Read For Rosa'); expect(await screen.findByText('From Ann')).toBeTruthy(); press('Print'); expect(print).toHaveBeenCalled(); press('Close');
  });
  it('reads again when the person comes back to the page', async () => { await open(); const n = calls('get').length; await settle(async () => { document.dispatchEvent(new Event('visibilitychange')); }); expect(calls('get').length).toBe(n + 1); });
});
