import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import board from './fixtures/travel-board.json';
import type { Board } from '@/components/travel/trunk/kit';

/** The fixture is a trip as the server sends it. Each test answers the actions it presses. */
const h = vi.hoisted(() => ({ guest: false, calls: [] as { action: string; input: Record<string, unknown> }[], say: {} as Record<string, unknown>, replace: vi.fn(), pins: [] as { pin?: string }[] }));
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('@/lib/guest', () => ({ useGuest: () => h.guest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: h.replace }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/lenses/travel' }));
vi.mock('next/dynamic', () => ({ default: () => (p: { markers: { pin?: string; lat: number; lng: number; label: string }[]; onMarkerClick?: (m: unknown) => void }) => { h.pins = p.markers; return <button type="button" onClick={() => p.onMarkerClick?.(p.markers[0])}>map of {p.markers.length}</button>; } }));
vi.mock('@/components/threads/WorkThread', () => ({ WorkThread: ({ on }: { on: string }) => <i data-testid="thread">{on}</i> }));
vi.mock('@/components/research/desk/pdf', () => ({ openPdf: async () => ({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'Hotel: Paper House', hasEOL: true }, {}] }) }), destroy: async () => {} }) }));

import TheTrunk from '@/components/travel/TheTrunk';
import SharedPage, { JoinPage } from '@/components/travel/trunk/SharedPage';
import { sampleEmail } from '@/components/travel/trunk/Paste';

const trip = (more: Record<string, unknown> = {}) => ({ ...structuredClone(board), ...more }) as unknown as Board;
const draft = { type: 'hotel', provider: 'Pousada da Vila', number: null, from: null, to: null, date: '2027-01-09', time: '15:00', endDate: '2027-01-10', endTime: null, confirmationCode: 'PV55310', seat: null, address: 'Largo da Vila 3', cost: 121, currency: 'EUR', missing: ['endTime'] };
const btn = (name: string | RegExp, i = 0) => screen.getAllByRole('button', { name })[i];
const press = (name: string | RegExp, i = 0) => flush(async () => { fireEvent.click(btn(name, i)); });
const room = (name: string) => flush(async () => { fireEvent.click(within(screen.getByRole('navigation', { name: 'Travel rooms' })).getByRole('button', { name })); });
const fill = (form: HTMLElement, values: Record<string, string>) => { for (const [k, v] of Object.entries(values)) fireEvent.change(form.querySelector(`[name="${k}"]`)!, { target: { value: v } }); };
const send = (form: HTMLElement) => flush(async () => { fireEvent.submit(form); });
const form = (name: string, i = 0) => screen.getAllByRole('form', { name })[i];
const last = (action: string) => h.calls.filter((c) => c.action === action).at(-1)?.input;
const open = async (props: Parameters<typeof TheTrunk>[0] = {}, on: Record<string, unknown> = {}) => { h.say = { 'trunk-board': trip(), ...on }; render(<TheTrunk {...props} />); await waitFor(() => expect(screen.queryByText('Undoing the straps…')).toBeNull()); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T18:00:00Z') });
  Object.assign(h, { guest: false, calls: [], say: {}, pins: [] }); h.replace.mockClear();
  lensRun.mockReset().mockImplementation(async (spec: string | { action: string; input: Record<string, unknown> }, named: string, given: Record<string, unknown>) => {
    const action = typeof spec === 'string' ? named : spec.action, input = typeof spec === 'string' ? given : spec.input;
    h.calls.push({ action, input }); const a = h.say[action], r = typeof a === 'function' ? (a as (i: unknown) => unknown)(input) : a;
    return { data: typeof r === 'string' ? { ok: false, error: r } : { ok: true, result: r ?? { note: 'Done.' } } };
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the trunk', () => {
  it('shows each booking, says which has no code, and what does not add up', async () => {
    await open();
    expect(btn(/^Newark to Lisbon, flight/).getAttribute('data-off')).toBeNull();
    expect(btn(/^Quinta das Camélias, hotel, .*needs its code$/).getAttribute('data-off')).toBe('true');
    expect(screen.getByTestId('thread').textContent).toBe('travel.trip:trip_s1');
    await press('Quinta das Camélias has no confirmation code yet.');
    expect(screen.getByRole('article', { name: 'Quinta das Camélias' })).toBeTruthy();
    expect(screen.getByTestId('thread').textContent).toBe('travel.booking:bkg_s6');
  });
  it('numbers the map by day and opens what a pin stands for', async () => {
    await open(); expect(h.pins.length).toBeGreaterThan(3); expect(h.pins.every((p) => /^\d$/.test(p.pin || ''))).toBe(true);
    await press(/^map of/); expect(screen.getByRole('navigation', { name: 'Travel rooms' })).toBeTruthy();
  });
  it('starts a trip only once the place is chosen, and keeps the form when the server says no', async () => {
    let first = true;
    await open({}, { 'trunk-board': () => (first ? { ...trip(), trip: null, trips: [] } : trip()), 'trunk-find-place': { places: [{ label: 'Porto, Portugal', lat: 41, lng: -8 }] }, 'trunk-trip-save': () => { first = false; return { trip: { id: 'trip_s1' }, note: 'Porto is ready.' }; } });
    fill(form('New trip'), { destination: 'Porto', startDate: '2027-01-02', endDate: '2027-01-05' }); await send(form('New trip'));
    expect(last('trunk-trip-save')).toBeUndefined(); await press('Go back'); fill(form('New trip'), { destination: 'Porto', startDate: '2027-01-02', endDate: '2027-01-05' }); await send(form('New trip'));
    await press('Porto, Portugal');
    expect(last('trunk-trip-save')).toMatchObject({ destination: 'Porto', place: { lat: 41 }, travelers: 1 });
    expect(screen.getByRole('status').textContent).toBe('Porto is ready.');
  });
  it('says so when the trunk will not open, and tries again', async () => {
    let down = true; h.say = { 'trunk-board': () => (down ? 'The records are busy.' : trip()) }; render(<TheTrunk />);
    expect((await screen.findByRole('alert')).textContent).toMatch('The records are busy.');
    down = false; await press('Try again'); expect(btn(/^Newark to Lisbon/)).toBeTruthy();
  });
  it('keeps the forecast to trips it can reach', async () => {
    await open(); await waitFor(() => expect(last('trunk-weather')).toMatchObject({ tripId: 'trip_s1' })); cleanup(); h.calls = [];
    const far = trip(); far.trip.startDate = '2027-06-01'; far.trip.endDate = '2027-06-04'; await open({}, { 'trunk-board': far }); await flush(async () => {}); expect(last('trunk-weather')).toBeUndefined();
  });
  it('invites, shares, stops sharing, blocks the calendar and carries the trip away', async () => {
    const on = trip({ invite: 'inv_1' }); on.trip.shared = 'pg_1'; let state = trip();
    await open({}, { 'trunk-board': () => state, 'trunk-export': { filename: 'trip.html', content: '<p>' } });
    await press('Plan it together'); fireEvent.change(screen.getByLabelText('Your name, as they’ll see it'), { target: { value: 'Mara' } }); state = on; await send(form('Plan it together'));
    expect(last('trunk-invite')).toMatchObject({ name: 'Mara' }); await press('Copy the invitation'); expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringMatching(/join=inv_1$/)); expect(btn('Copied')).toBeTruthy();
    await press(/^Close it/); await press(/^Yes, close it/); expect(last('trunk-invite')).toMatchObject({ on: false });
    await press(/^Stop sharing/); await press(/^Yes, stop/); expect(last('trunk-share')).toMatchObject({ on: false });
    await press(/^Block /); expect(last('trunk-calendar')).toMatchObject({ tripId: 'trip_s1' });
    await press('Save the page'); await press('Calendar file'); await press('Download everything'); expect(h.calls.filter((c) => c.action === 'trunk-export').map((c) => c.input.format)).toEqual(['page', 'ics', 'json']); expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(3);
    await press('Add someone'); fill(form('Add someone'), { name: 'Ines', role: 'Sister' }); await send(form('Add someone')); expect(last('trunk-companion-save')).toMatchObject({ name: 'Ines', role: 'Sister' });
    await press('Remove Noor'); await press('Keep'); await press('Remove Noor'); await press('Yes, remove Noor'); expect(last('trunk-companion-delete')).toMatchObject({ id: 'cmp_s2' });
    await press(/^Delete this trip/); await press(/^Yes, delete/); expect(last('trunk-trip-delete')).toBeTruthy(); expect(last('trunk-board')).toMatchObject({ tripId: null });
  });
  it('lets someone else’s trip be read, but not changed by a viewer', async () => {
    await open({}, { 'trunk-board': trip({ role: 'viewer', papers: [] }) });
    expect(screen.queryByRole('button', { name: /^Paste a confirmation/ })).toBeNull(); expect(screen.queryByRole('button', { name: 'Change the trip' })).toBeNull();
    await room('Bookings'); expect(screen.queryByLabelText('The words of the confirmation')).toBeNull();
    await room('Trunk'); await press(/^Leave this trip/); await press(/^Yes, leave/); expect(last('trunk-leave')).toBeTruthy();
  });
});

describe('bookings', () => {
  it('reads a pasted email, shows it first, and puts it on the trunk only when asked', async () => {
    await open({ room: undefined }, { 'trunk-read': { bookings: [draft] }, 'trunk-booking-save': { booking: { id: 'bkg_s4' }, labelPasted: true, note: 'It is on the trunk.' } }); await room('Bookings');
    fireEvent.change(screen.getByLabelText('The words of the confirmation'), { target: { value: 'Hotel: Pousada da Vila' } }); await press('Read it');
    expect(screen.getByText(/Couldn’t read:/).textContent).toMatch(/endtime/i); expect(last('trunk-booking-save')).toBeUndefined();
    await send(form('Put it on the trunk')); expect(last('trunk-booking-save')).toMatchObject({ provider: 'Pousada da Vila', confirmationCode: 'PV55310', cost: 121 });
    expect(btn(/^Casa do Largo/).getAttribute('data-new')).toBe('true');
  });
  it('reads a pasted page at once, a PDF, and refuses a file that is too big', async () => {
    await open({ room: 'bookings' }, { 'trunk-read': { bookings: [draft, { ...draft, provider: 'Second' }] } }); const area = screen.getByLabelText('The words of the confirmation');
    await flush(async () => { fireEvent.paste(area, { clipboardData: { getData: () => sampleEmail('2027-01-09') } }); }); expect(last('trunk-read')?.text).toMatch('Check-out: Sunday, January 10, 2027'); expect(screen.getByText(/^2 bookings read/)).toBeTruthy(); await press('Not this one'); expect(screen.queryAllByText('Not this one')).toHaveLength(1);
    const box = screen.getByLabelText('Choose a file'); await flush(async () => { fireEvent.change(box, { target: { files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] } }); }); await waitFor(() => expect(last('trunk-read')?.text).toMatch('Paper House'));
    const big = new File(['x'], 'big.txt'); Object.defineProperty(big, 'size', { value: 9e6 }); await flush(async () => { fireEvent.drop(screen.getByRole('region', { name: 'Paste a confirmation' }), { dataTransfer: { files: [big] } }); }); expect(screen.getByText(/over 8 MB/)).toBeTruthy();
  });
  it('brings in a spreadsheet, and a trip downloaded from here', async () => {
    await open({ room: 'bookings' }, { 'trunk-import': { imported: 0, note: '0 added, 2 already here.' } }); const box = screen.getByLabelText('Choose a file'), give = (name: string, text: string) => flush(async () => { fireEvent.change(box, { target: { files: [new File([text], name)] } }); });
    await give('trip.csv', 'Kind,Company,Check in,Check out,Code,Price\nHotel,"Casa ""Azul"", Porto",2027-01-06,2027-01-08,AZ1,120\n'); await waitFor(() => expect(last('trunk-import')?.rows).toEqual([{ type: 'hotel', provider: 'Casa "Azul", Porto', date: '2027-01-06', endDate: '2027-01-08', confirmationCode: 'AZ1', cost: '120' }]));
    expect(await screen.findByText('0 added, 2 already here.')).toBeTruthy(); await give('t.json', JSON.stringify({ bookings: [{ type: 'rail' }, { type: 'car', status: 'cancelled' }] })); await waitFor(() => expect(last('trunk-import')?.rows).toEqual([{ type: 'rail' }]));
    h.say['trunk-read'] = { bookings: [draft] }; await give('odd.csv', 'a,b\n1,2'); await waitFor(() => expect(last('trunk-read')?.text).toBe('a,b\n1,2'));
  });
  it('says what Gmail said, and offers to connect it', async () => {
    await open({ room: 'bookings' }, { 'trunk-inbox': { connected: false, available: true, found: [], note: 'Gmail is not connected.' }, connect: 'off' }); await press('Look in my Gmail');
    expect(screen.getByText('Gmail is not connected.')).toBeTruthy(); await press('Connect Gmail'); expect(screen.getByText(/can’t be connected right now/)).toBeTruthy();
    h.say['trunk-inbox'] = { connected: true, available: true, found: [{ subject: 'Your stay', booking: draft }], note: '' }; await press('Look in my Gmail'); expect(screen.getByText('From “Your stay”')).toBeTruthy();
    h.say['trunk-read'] = 'No booking in that.'; fireEvent.change(screen.getByLabelText('The words of the confirmation'), { target: { value: 'hello there' } }); await press('Read it'); expect(screen.getByText('No booking in that.')).toBeTruthy();
  });
  it('fills a missing night by hand, and changes, cancels, removes and calendars a booking', async () => {
    await open({ room: undefined, start: null }, { 'trunk-booking-save': { booking: { id: 'bkg_s4' }, labelPasted: true } }); await press(/No bed booked for the night/, 0); const f = form('Save it');
    expect((f.querySelector('[name=date]') as HTMLInputElement).value).toBe('2027-01-09'); fill(f, { provider: 'A bed' }); h.say['trunk-find-place'] = { places: [{ label: 'Sintra', lat: 38, lng: -9 }] }; await press('Find it on the map'); await press('Sintra'); await send(f); expect(last('trunk-booking-save')).toMatchObject({ type: 'hotel', provider: 'A bed', place: { label: 'Sintra' } });
    await press(/^Casa do Largo/); await press('Copy'); await press('Put it on my calendar'); expect(last('trunk-booking-calendar')).toMatchObject({ id: 'bkg_s4' });
    await press('Change it'); await send(form('Save it')); expect(last('trunk-booking-save')).toMatchObject({ id: 'bkg_s4' }); 
    await press(/^Casa do Largo/); await press(/^Mark cancelled/); await press(/^Yes, mark/); expect(last('trunk-booking-save')).toMatchObject({ status: 'cancelled' }); await press(/^Take it off the trunk/); await press(/^Yes, take it off the trunk/); expect(last('trunk-booking-delete')).toMatchObject({ id: 'bkg_s4' });
  });
  it('can bring a cancelled booking back', async () => {
    const b = trip(); Object.assign(b.bookings[1], { status: 'cancelled', labelPasted: false }); await open({ room: 'bookings', start: 'bkg_s4' }, { 'trunk-board': b }); expect(screen.getByText('Cancelled')).toBeTruthy(); await press('It’s back on'); expect(last('trunk-booking-save')).toEqual(expect.not.objectContaining({ status: 'cancelled' }));
  });
});

describe('days, papers, packing, money and notes', () => {
  it('adds, changes, moves and removes plans', async () => {
    await open({ room: 'days' }); await press('Add a plan'); fill(form('Add a plan'), { title: 'Tram 28', time: '09:30' }); await send(form('Add a plan')); expect(last('trunk-day-add')).toMatchObject({ title: 'Tram 28', day: '2027-01-06', time: '09:30' });
    fireEvent.change(screen.getByLabelText(/^Give Pastéis/), { target: { value: '2027-01-08' } }); expect(last('trunk-day-add')).toMatchObject({ id: 'itin_s14', day: '2027-01-08' }); await flush(async () => {});
    await press('Pastéis de nata, somewhere good'); await press(/^Remove Pastéis/); await press(/^Yes, remove Pastéis/); expect(last('trunk-day-delete')).toMatchObject({ id: 'itin_s14' });
  });
  it('shows the forecast and a night with no bed', async () => {
    const b = trip({ weather: { at: '2026-12-25T10:00:00Z', source: 'Open-Meteo' } }); b.days[1].weather = { day: b.days[1].day, high: 14.4, low: 9, rain: 0, code: 61 }; b.days[3].bed = null; await open({ room: 'days' }, { 'trunk-board': b });
    expect(screen.getByText('Rain 9–14°')).toBeTruthy(); expect(screen.getByText('No bed booked for this night')).toBeTruthy(); expect(last('trunk-weather')).toBeUndefined();
  });
  it('keeps paper numbers hidden until asked, and files with their paper', async () => {
    const b = trip(); b.papers[0].files = [{ id: 'f1', name: 'scan.txt', bytes: 3 }]; await open({ room: 'papers' }, { 'trunk-board': b, 'trunk-number': { number: 'P990417' }, 'travel-doc-attachment-download': { fileName: 'scan.txt', mimeType: 'text/plain', data: btoa('abc') } });
    expect(screen.queryByText('P990417')).toBeNull(); await press('Show'); expect(screen.getByText('P990417')).toBeTruthy(); await press('Hide'); expect(screen.queryByText('P990417')).toBeNull(); await press('scan.txt'); expect(URL.createObjectURL).toHaveBeenCalled();
    const box = screen.getAllByLabelText('Add a file')[0]; await flush(async () => { fireEvent.change(box, { target: { files: [new File(['hello'], 'visa.txt', { type: 'text/plain' })] } }); }); await waitFor(() => expect(last('travel-doc-attachment-upload')).toMatchObject({ docId: 'doc_s15', data: expect.stringMatching(/aGVsbG8=$/) }));
    const big = new File(['x'], 'b.txt'); Object.defineProperty(big, 'size', { value: 6e6 }); await flush(async () => { fireEvent.change(box, { target: { files: [big] } }); }); expect(screen.getByRole('alert').textContent).toMatch('5 MB');
    fill(form('Add a paper'), { title: 'Visa', kind: 'visa', number: 'V1' }); await send(form('Add a paper')); expect(last('trunk-paper-save')).toMatchObject({ title: 'Visa', kind: 'visa', number: 'V1', everyTrip: false }); await press('Change it'); await send(form('Change Your passport')); expect(last('trunk-paper-save')).not.toHaveProperty('number');
    fill(form('Add a membership'), { program: 'Miles', number: '9' }); await send(form('Add a membership')); expect(last('trunk-membership-save')).toMatchObject({ program: 'Miles' });
  });
  it('packs', async () => {
    await open({ room: 'pack' }); fireEvent.click(screen.getByRole('checkbox', { name: 'Passport' })); await flush(async () => {}); expect(last('trunk-pack-toggle')).toMatchObject({ done: true }); fill(form('Add something to pack'), { items: 'Hat, book' }); await send(form('Add something to pack')); expect(last('trunk-pack-add')?.items).toEqual(['Hat', ' book']);
    await press('Add them all'); expect((last('trunk-pack-add')?.items as string[]).length).toBeGreaterThan(2); await press(/^Add Neck pillow/); expect(last('trunk-pack-add')?.items).toEqual(['Neck pillow']);
  });
  it('adds up money by currency, and says who owes whom', async () => {
    const b = trip(); b.money.others = [{ currency: 'USD', total: 20 }]; await open({ room: 'money' }, { 'trunk-board': b, 'currency-convert': 'The rate is not answering.' });
    expect(screen.getByText('You owe Noor')).toBeTruthy(); expect(screen.getAllByText(/ left$/).length).toBeTruthy(); await press('What’s that in EUR?'); expect(screen.getByRole('alert').textContent).toBe('The rate is not answering.'); h.say['currency-convert'] = { converted: 18.5, date: '2026-12-24' }; await press('What’s that in EUR?'); expect(screen.getByText(/€18.50 at the European Central Bank rate/)).toBeTruthy();
    fill(form('Note a cost'), { what: 'Lunch', amount: '30' }); await send(form('Note a cost')); expect(last('trunk-spend-add')).toMatchObject({ what: 'Lunch', amount: 30, paidBy: 'You', split: ['You', 'Noor'] }); await press('Change the plan'); fill(form('Set a plan'), { food: '400' }); await send(form('Set a plan')); expect(last('trunk-budget-set')).toMatchObject({ categories: { food: '400' } });
    await press('Remove Tram passes'); await press('Yes, remove Tram passes'); expect(last('trunk-spend-delete')).toBeTruthy();
  });
  it('knows the country, and opens a note whose source is not quite a web address', async () => {
    const b = trip(); b.notes.push({ id: 'n2', title: 'Odd', body: 'x', source: 'https://', sourceDate: null }, { id: 'n3', title: 'Even', body: 'y', source: 'https://www.cp.pt/x', sourceDate: '2026-12-01' }); await open({ room: 'know' }, { 'trunk-board': b });
    expect(screen.getByText('Euro, €')).toBeTruthy(); expect(screen.getByText('https://')).toBeTruthy(); expect(screen.getByRole('link', { name: 'www.cp.pt' })).toBeTruthy(); fill(form('Add a note'), { title: 'Door', body: '4411' }); await send(form('Add a note')); expect(last('trunk-note-save')).toMatchObject({ body: '4411' });
  });
});

describe('without an account', () => {
  it('works a sample, replaying every step and saving nothing', async () => {
    h.guest = true; h.say = { 'trunk-sample': (i: { steps: unknown[] }) => ({ board: trip(), result: i.steps.length ? { note: 'Packed.' } : null }) }; render(<TheTrunk />); await screen.findByText('This is a sample trip.');
    await room('Pack'); await press(/^Add Neck pillow/); await press(/^Add Refillable bottle/); expect((last('trunk-sample')?.steps as unknown[]).length).toBe(2); expect(h.calls.every((c) => c.action === 'trunk-sample')).toBe(true); expect(screen.getByRole('link', { name: 'Start your own, free' }).getAttribute('href')).toMatch('register');
  });
  it('shows people at home the days and flights', async () => {
    const f = trip().bookings[0]; h.guest = true; h.say = { 'trunk-page': { ...trip().trip, today: '2026-12-25', days: trip().days, flights: [{ ...f, number: f.number, from: f.fromPlace, to: f.toPlace, minutes: 400 }] } }; render(<SharedPage pageId="pg_1" />); expect(await screen.findByText('Newark to Lisbon')).toBeTruthy(); expect(screen.getByText('Keep your own trips, free')).toBeTruthy(); cleanup();
    h.say = { 'trunk-page': 'This page is no longer shared.' }; render(<SharedPage pageId="pg_1" />); expect((await screen.findByRole('alert')).textContent).toMatch('no longer shared');
  });
  it('joins a trip with a name', async () => {
    h.say = { 'trunk-peek': { from: 'Mara', name: 'Porto', destination: 'Porto', startDate: '2027-01-02', endDate: '2027-01-05' }, 'trunk-join': 'That name is taken.' }; render(<JoinPage inviteId="inv_1" />); await screen.findByText('Mara wants you along'); fill(form('Join the trip'), { name: 'Ines' }); await send(form('Join the trip')); expect(screen.getByRole('alert').textContent).toBe('That name is taken.');
    h.say['trunk-join'] = { tripId: 'trip_9' }; await send(form('Join the trip')); expect(h.replace).toHaveBeenCalledWith('/lenses/travel?trip=trip_9'); cleanup(); h.guest = true; render(<JoinPage inviteId="inv_1" />); expect((await screen.findByText('Make a free account to join')).getAttribute('href')).toMatch('register');
  });
});
