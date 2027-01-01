import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import kept from './fixtures/events-board.json';
import type { Board, Page, Ticket } from '@/components/events/box/kit';

/** The fixture is what the server sends. Each test answers the actions it presses. */
const h = vi.hoisted(() => ({ guest: false, calls: [] as { action: string; input: Record<string, unknown> }[], say: {} as Record<string, unknown>, replace: vi.fn(), query: '' }));
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('@/lib/guest', () => ({ useGuest: () => h.guest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: h.replace, push: h.replace }), useSearchParams: () => new URLSearchParams(h.query), usePathname: () => '/lenses/events' }));
vi.mock('next/dynamic', () => ({ default: () => () => <i data-testid="map" /> }));
vi.mock('@/components/threads/WorkThread', () => ({ WorkThread: ({ on }: { on: string }) => <i data-testid="thread">{on}</i> }));
vi.mock('jsqr', () => ({ default: () => ({ data: 'https://x.test/T' }) }));

import TheBoxOffice from '@/components/events/TheBoxOffice';
import PublicEvent from '@/components/events/box/PublicEvent';
import DoorPage from '@/components/events/box/DoorPage';
import { guestsOf } from '@/components/events/box/GuestsRoom';
import { shrink } from '@/components/events/box/DesignRoom';
import { scan } from '@/components/events/box/scan';
import { isPublicPagePath, SHARED_LINK } from '@/lib/public-pages';

const mine = (more: Record<string, unknown> = {}) => ({ ...structuredClone(kept.mine), ...more }) as unknown as Board;
const full = (more: Record<string, unknown> = {}) => ({ ...structuredClone(kept.board), ...more }) as unknown as Board;
const btn = (name: string | RegExp, i = 0) => screen.getAllByRole('button', { name })[i];
const press = (name: string | RegExp, i = 0) => flush(async () => { fireEvent.click(btn(name, i)); });
const room = (name: string) => flush(async () => { fireEvent.click(within(screen.getByRole('navigation', { name: 'Events rooms' })).getByRole('button', { name })); });
const fill = (form: HTMLElement, values: Record<string, string>) => { for (const [k, v] of Object.entries(values)) fireEvent.change(form.querySelector(`[name="${k}"]`)!, { target: { value: v } }); };
const send = (form: HTMLElement) => flush(async () => { fireEvent.submit(form); });
const form = (name: string | RegExp, i = 0) => screen.getAllByRole('form', { name })[i];
const last = (action: string) => h.calls.filter((c) => c.action === action).at(-1)?.input;
const settle = () => flush(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async (props: Parameters<typeof TheBoxOffice>[0] = {}, on: Record<string, unknown> = {}) => { h.say = { 'box-board': mine(), ...on }; render(<TheBoxOffice {...props} />); await waitFor(() => expect(screen.queryByText('Raising the shutter…')).toBeNull()); };
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T18:00:00Z') }); localStorage.clear(); window.history.replaceState(null, '', '/');
  Object.assign(h, { guest: false, calls: [], say: {}, query: '' }); h.replace.mockClear();
  lensRun.mockReset().mockImplementation(async (spec: string | { action: string; input: Record<string, unknown> }, named: string, given: Record<string, unknown>) => {
    const action = typeof spec === 'string' ? named : spec.action, input = typeof spec === 'string' ? given : spec.input;
    h.calls.push({ action, input }); const a = h.say[action], r = typeof a === 'function' ? (a as (i: unknown) => unknown)(input) : a;
    return { data: typeof r === 'string' ? { ok: false, error: r } : { ok: true, result: r ?? { note: 'Done.' } } };
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } }); Element.prototype.scrollIntoView = vi.fn(); Element.prototype.scrollTo = vi.fn() as never;
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the box office', () => {
  it('shows what is on, what needs a look, and carries the event into the chain', async () => {
    await open(); expect(screen.getByTestId('thread').textContent).toBe(`events.event:${kept.mine.event.id}`);
    expect(screen.getByRole('navigation', { name: 'Events rooms' })).toBeTruthy();
    await press('Change it'); fill(form('Change the event'), { name: 'Block party 2' }); await send(form('Change the event')); expect(last('box-event-save')).toMatchObject({ eventId: kept.mine.event.id, name: 'Block party 2' });
    await press('Use this event again'); const again = screen.getByLabelText('Day of the next one'); fireEvent.change(again, { target: { value: '2028-01-20' } }); await send(again.closest('form')!); expect(last('box-event-copy')).toMatchObject({ day: '2028-01-20' });
    await press('Open it'); await room('Lobby'); await press('Call it off'); expect(last('box-event-off')).toMatchObject({ off: true }); await press(/^Delete/); await press(/^Yes/); expect(last('box-event-delete')).toBeTruthy();
  });
  it('starts the first event, and keeps what was typed when the server says no', async () => {
    let made = false; await open({}, { 'box-board': () => (made ? mine() : { today: '2026-12-25', events: [], kinds: kept.mine.kinds, event: null }), 'box-event-save': () => (made ? { event: { id: kept.mine.event.id }, note: 'Block party is in the lobby.' } : 'Give it a day first.') });
    await press('Wedding'); fill(form('New event'), { name: 'Nell and Ravi', day: '2027-02-01' }); await send(form('New event')); expect(screen.getByRole('alert').textContent).toMatch('Give it a day first.'); expect(screen.getByLabelText<HTMLInputElement>('Its name').value).toBe('Nell and Ravi');
    made = true; await send(form('New event')); expect(last('box-event-save')).toMatchObject({ kind: 'wedding', name: 'Nell and Ravi' }); expect(screen.getByRole('status').textContent).toMatch('in the lobby');
  });
  it('finds the venue on the map before it saves, and asks which one', async () => {
    const places = { places: [{ label: 'Mill Street, Leeds', lat: 53.8, lng: -1.5 }] }; await open({}, { 'box-find-place': places }); await press('New event'); fill(form('New event'), { name: 'Tea', day: '2027-02-01', address: 'Mill Street' }); await send(form('New event'));
    expect(last('box-event-save')).toBeUndefined(); await press('Go back'); expect(screen.getByLabelText<HTMLInputElement>('Its name').value).toBe('Tea'); await send(form('New event')); await press('Mill Street, Leeds'); expect(last('box-event-save')).toMatchObject({ name: 'Tea', place: { lat: 53.8 } });
  });
  it('sends you to whatever needs a look', async () => {
    const b = full(); b.events = [...b.events, { ...b.events[0], id: 'evt_two', name: 'Second night' }]; await open({}, { 'box-board': b }); await press('Show me'); expect(within(screen.getByRole('navigation', { name: 'Events rooms' })).getByRole('button', { current: 'page' }).textContent).not.toBe('Lobby');
    for (const x of b.checks) { await room('Lobby'); await press(x.text); } await room('Lobby'); await press(/Second night/); expect(last('box-board')).toMatchObject({ eventId: 'evt_two' });
  });
  it('says so when it will not open, and tries again', async () => {
    let down = true; h.say = { 'box-board': () => (down ? 'The records are busy.' : mine()) }; render(<TheBoxOffice />); expect((await screen.findByRole('alert')).textContent).toMatch('The records are busy.');
    down = false; await press('Try again'); expect(screen.getByRole('navigation', { name: 'Events rooms' })).toBeTruthy();
  });
  it('lets a visitor work a sample that saves nothing', async () => {
    h.guest = true; await open({}, { 'box-sample': (i: { steps: unknown[] }) => ({ board: full(), result: { note: `Step ${i.steps.length}` } }) }); expect(screen.getByText('This is a sample event.')).toBeTruthy(); expect(screen.getByRole('link', { name: 'Put on your own, free' })).toBeTruthy();
    await room('Floor'); await press('Seat everyone left'); expect(last('box-sample')).toMatchObject({ steps: [{ action: 'box-seat-all' }] }); expect(h.calls.every((c) => c.action === 'box-sample')).toBe(true); expect(screen.queryByTestId('thread')).toBeNull();
  });
});

describe('the sign', () => {
  it('each line of the sign reads as whole words once, not letter by letter', async () => {
    const { default: Marquee } = await import('@/components/events/box/Marquee');
    render(<Marquee top="Sat, Jun 12" name="TEST block party" under="All welcome" lit />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('TEST block party');
    expect(screen.getByText('Sat, Jun 12')).toBeInTheDocument();
    expect(screen.getByText('All welcome')).toBeInTheDocument();
    for (const hidden of document.querySelectorAll('i')) expect(hidden.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('designing the page', () => {
  it('shows a change at once, saves it together, and publishes what was typed last', async () => {
    const onRoomChange = vi.fn(); await open({ onRoomChange }, { 'box-publish': { first: true, note: 'Your page is up.' } }); await room('Design RSVP');
    await press('Gig poster'); await press('Ticket'); await press('Berry'); fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'STREET!' } }); fireEvent.click(screen.getByRole('switch', { name: 'How many are coming so far' })); fireEvent.change(screen.getByLabelText(/^Meals to choose/), { target: { value: 'Pie\n\nCake' } }); fireEvent.change(screen.getByLabelText(/^Your own questions/), { target: { value: 'Bringing a chair?' } });
    expect(screen.getAllByText('STREET!').length).toBeGreaterThan(1); expect(last('box-design-save')).toBeUndefined();
    await press(/^Publish the/); expect(last('box-design-save')).toMatchObject({ theme: 'poster', layout: 'ticket-stub', colour: 'berry', headline: 'STREET!', meals: ['Pie', 'Cake'], questions: [{ text: 'Bringing a chair?' }] }); expect(h.calls.filter((c) => c.action === 'box-design-save').length).toBe(1);
    expect(last('box-publish')).toBeTruthy(); expect(onRoomChange).toHaveBeenLastCalledWith('lobby');
  });
  it('does not publish when the last change was refused, and takes the page down only when asked twice', async () => {
    await open({ room: 'page' }, { 'box-design-save': 'That headline is too long.' }); fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'x' } }); await press(/^Publish the/); expect(last('box-publish')).toBeUndefined(); expect(screen.getByRole('alert').textContent).toMatch('too long');
    await press(/^Take it down/); expect(last('box-publish')).toBeUndefined(); await press(/^Yes/); expect(last('box-publish')).toMatchObject({ off: true });
  });
  it('makes a photo small enough to send', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4000, height: 2000 }))); const drawn = vi.fn(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: drawn } as never); const sizes = [500_000, 20]; vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => 'd'.repeat(sizes.shift()!));
    expect((await shrink(new File([], 'a.jpg'))).length).toBe(20); expect(drawn.mock.calls.map((c) => c[3])).toEqual([1800, 1500]);
  });
});

describe('the guest list', () => {
  it('reads names, emails and party sizes from a paste or a spreadsheet', () => {
    expect(guestsOf('Ana Reyes, ana@x.com\n- Tom Beck +2\n\n<bo@x.com>')).toEqual([{ name: 'Ana Reyes', email: 'ana@x.com' }, { name: 'Tom Beck', email: '', size: '3' }, { name: 'bo@x.com', email: 'bo@x.com' }]);
    expect(guestsOf('First name;Last name;E-mail;RSVP;Party size\r\n"Reyes; Ana";R;ana@x.com;yes;2')).toEqual([expect.objectContaining({ name: 'Reyes; Ana R', email: 'ana@x.com', reply: 'yes', size: '2' })]); expect(guestsOf('')).toEqual([]);
  });
  it('counts on each tab the names it will show', async () => {
    await open({ room: 'guests' }, { 'box-board': full() }); for (const t of within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button')) { fireEvent.click(t); expect(document.querySelectorAll('ul[class*="guests"] > li')).toHaveLength(Number(/\d+$/.exec(t.textContent!)![0])); }
  });
  it('finds, changes, adds, brings in, writes to and downloads', async () => {
    await open({ room: 'guests' }, { 'box-export': { filename: 'g.csv', content: 'a', mime: 'text/csv' } });
    fireEvent.change(screen.getByLabelText('Find a guest'), { target: { value: 'nobody' } }); expect(screen.getByText('Nobody matches that.')).toBeTruthy(); fireEvent.change(screen.getByLabelText('Find a guest'), { target: { value: 'lee' } });
    await press(/Sam Field/); expect(screen.getByRole('form', { name: 'Change Sam Field' })).toBeTruthy(); fill(form('Change Sam Field'), { note: 'Late' }); await send(form('Change Sam Field')); expect(last('box-guest-save')).toMatchObject({ name: 'Sam Field', size: 2, note: 'Late', people: [{ meal: 'Pie' }, { name: 'Lee', meal: 'Soup' }] });
    await press('Add a guest'); fill(form('Add a guest'), { name: 'Bo' }); await send(form('Add a guest')); expect(last('box-guest-save')).toMatchObject({ name: 'Bo' });
    fireEvent.change(screen.getByLabelText('Names'), { target: { value: 'Ana Reyes\nBo' } }); await press('Add 2 names'); expect(last('box-guests-import')).toMatchObject({ rows: [{ name: 'Ana Reyes' }, { name: 'Bo' }] });
    fill(form('Write to your guests'), { to: 'coming', body: 'See you there' }); await send(form('Write to your guests')); expect(last('box-message-send')).toMatchObject({ to: 'coming', body: 'See you there' });
    await press('Download the list'); await settle(); expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
  });
});

describe('the floor, the running order and the back office', () => {
  it('seats a party by tapping, moves it, and changes a table', async () => {
    const b = full(), seated = b.tables.find((t) => t.people.length)!; await open({ room: 'floor' }, { 'box-board': b }); await press(/^Ivo Petrov/); await press(new RegExp(`^${b.tables[3].label}`)); expect(last('box-seat')).toMatchObject({ tableId: b.tables[3].id });
    await press(new RegExp(`^${seated.label}`)); await press('Stand up'); expect(last('box-seat')).not.toHaveProperty('tableId', expect.anything()); const f = screen.getByLabelText('Its name').closest('form')!; fill(f, { label: 'Top table', seats: '10' }); await send(f); expect(last('box-table-save')).toMatchObject({ id: seated.id, label: 'Top table', seats: 10 });
    fireEvent.keyDown(btn(new RegExp(`^${b.tables[3].label}`)), { key: 'ArrowRight' }); await settle(); expect(last('box-table-save')).toMatchObject({ id: b.tables[3].id, x: b.tables[3].x + 2 });
    const more = form('Add tables'); fill(more, { count: '3', seats: '6', shape: 'square' }); await send(more); expect(last('box-table-save')).toMatchObject({ count: 3, seats: 6, shape: 'square' });
  });
  it('runs late from one row on, and shows what is on now', async () => {
    await open({ room: 'show' }, { 'box-board': full() }); await press('Change Supper'); await press('15 min later'); expect(last('box-show-late')).toMatchObject({ by: 15, id: kept.board.show.find((x) => x.title === 'Supper')!.id });
    const add = screen.getAllByLabelText('What happens').at(-1)!.closest('form')!; fireEvent.change(within(add).getByLabelText('What happens'), { target: { value: 'Speeches' } }); await send(add); expect(last('box-show-save')).toMatchObject({ title: 'Speeches' });
  });
  it('keeps the costs, suppliers and jobs, and the calendar', async () => {
    await open({ room: 'office', start: kept.board.vendors[0].id }, { 'box-board': full() }); expect(screen.getByTestId('thread').textContent).toBe(`events.supplier:${kept.board.vendors[0].id}`);
    await press('Add a supplier'); const who = screen.getAllByLabelText('Who').at(-1)!.closest('form')!; fill(who, { name: 'Mill Bakery', cost: '320.5' }); await send(who); expect(last('box-vendor-save')).toMatchObject({ name: 'Mill Bakery', cost: 320.5 });
    await press('Add a cost'); const line = screen.getAllByLabelText('For').at(-1)!.closest('form')!; fill(line, { what: 'Paint', planned: '12' }); await send(line); expect(last('box-line-save')).toMatchObject({ what: 'Paint', planned: 12 });
    const job = form('Add a job'); fill(job, { title: 'Buy ice' }); await send(job); expect(last('box-task-save')).toMatchObject({ title: 'Buy ice' }); await press(/^Put it on my calendar/); expect(last('box-calendar')).toBeTruthy();
    await press('Change the budget'); const m = form('Budget'); fill(m, { limit: '900', currency: 'gbp' }); await send(m); expect(last('box-money-set')).toMatchObject({ limit: 900 });
  });
});

describe('the door', () => {
  it('tears the ticket only when the server let them in, and says why when it did not', async () => {
    const ok = { 'box-check-in': { ok: true } }; await open({ room: 'door' }, ok); const g = kept.mine.guests[0]; h.say = new Proxy({}, { get: (_t, k) => (k === 'box-board' ? mine() : 'No ticket has that code.') });
    fireEvent.change(screen.getByLabelText('Name or ticket code'), { target: { value: 'ZZZ-9999' } }); await send(screen.getByLabelText('Name or ticket code').closest('form')!); expect(screen.getByText('Not let in')).toBeTruthy(); expect(document.querySelector('[data-torn]')).toBeNull();
    h.say = new Proxy({}, { get: (_t, k) => (k === 'box-board' ? mine() : { name: g.name, code: g.code, n: 2 }) }); fireEvent.change(screen.getByLabelText('Name or ticket code'), { target: { value: g.code } }); await send(screen.getByLabelText('Name or ticket code').closest('form')!); expect(document.querySelector('[data-torn]')).toBeTruthy();
    await press('Make a new one'); expect(last('box-door-link')).toBeTruthy();
  });
  it('keeps scans on the phone with no signal and sends each once it is back', async () => {
    const sent: Record<string, unknown>[] = []; let up = true; const list = structuredClone(kept.door); vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => { if (!up) throw new Error('offline'); const b = JSON.parse(o.body); if (b.do) { sent.push(b); list.arrived += 2; list.guests[0].arrived = 2; } return json({ ok: true, result: { ...structuredClone(list), last: b.do ? { name: 'Sam Field', n: 2 } : null } }); }));
    window.history.replaceState(null, '', '/e/door#secretsecretkey'); render(<DoorPage />); expect(await screen.findByText('Block party')).toBeTruthy(); up = false; await press('Let Sam Field in'); expect(screen.getByText(/1 scan kept on this phone/)).toBeTruthy(); expect(JSON.parse(localStorage.getItem('concord-door-wait:secretsecret')!)).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Name or ticket code'), { target: { value: kept.door.guests[0].code } }); await send(screen.getByLabelText('Name or ticket code').closest('form')!); expect(screen.getByText(/is already in/)).toBeTruthy(); expect(sent).toHaveLength(0);
    up = true; await flush(async () => { window.dispatchEvent(new Event('online')); }); await waitFor(() => expect(screen.queryByText(/kept on this phone/)).toBeNull()); expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ do: 'in', at: expect.any(String) });
  });
  it('explains a door link with no key', async () => { render(<DoorPage />); expect((await screen.findByRole('alert')).textContent).toMatch('missing its key'); });
  it('reads a code from the camera, and lets the camera go', async () => {
    const stop = vi.fn(); Object.assign(navigator, { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) } }); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: [] }) } as never);
    const v = Object.assign(document.createElement('video'), { play: async () => {} }); Object.defineProperties(v, { videoWidth: { value: 1280 }, videoHeight: { value: 720 }, srcObject: { value: null, writable: true } }); const got: string[] = [], off = await scan(v, (c) => got.push(c)); await waitFor(() => expect(got).toEqual(['https://x.test/T'])); off(); expect(stop).toHaveBeenCalled();
    navigator.mediaDevices.getUserMedia = vi.fn(async () => { throw new Error('no'); }); await expect(scan(v, () => {})).rejects.toThrow('Allow it in your browser');
  });
});

describe('a guest', () => {
  const page = kept.page as unknown as Page & { ticket: null }, withTicket = { ...kept.ticket, page: undefined } as unknown as Page & { ticket: Ticket };
  it('replies without an account, gets a ticket, and can change it', async () => {
    const posts: { body: Record<string, unknown> }[] = []; let done = false;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o?: { method?: string; body?: string }) => { if (o?.method === 'POST') { posts.push({ body: JSON.parse(o.body!) }); done = true; return json({ ok: true, result: { r: 'secret-secret', note: 'You’re coming. This is your ticket.' } }); } return json({ ok: true, result: done ? withTicket : page }); }));
    render(<PublicEvent slug="block-party" />); const f = await screen.findByRole('form', { name: 'Your reply' }); await press('Yes'); fill(f, { name: 'Sam Field', email: 'sam@example.com' }); await press('One more'); for (const s of f.querySelectorAll('select')) fireEvent.change(s, { target: { value: 'Pie' } }); await send(f);
    expect(posts[0].body).toMatchObject({ reply: 'yes', name: 'Sam Field', size: 2, people: [{ meal: 'Pie' }, { meal: 'Pie' }] }); expect(await screen.findByText('Show this at the door')).toBeTruthy(); expect(window.location.hash).toBe('#r=secret-secret'); expect(JSON.stringify({ ...localStorage })).not.toContain('secret-secret');
    await press('Add to my calendar'); await press('Copy this ticket’s link'); expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringMatching(/\/e\/block-party#r=secret-secret$/)); await press('Stop emails about this event'); expect(posts.at(-1)!.body).toMatchObject({ stop: true, r: 'secret-secret' });
    await press('Change my reply'); await press('Can’t make it'); await send(form('Your reply')); expect(posts.at(-1)!.body).toMatchObject({ reply: 'no', r: 'secret-secret' });
  });
  it('keeps the form when a reply does not send, and says when a page is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o?: { method?: string }) => (o?.method === 'POST' ? json({ ok: false, error: 'That event is full.' }, 400) : json({ ok: true, result: page })))); render(<PublicEvent slug="x" />); const f = await screen.findByRole('form', { name: 'Your reply' }); await press('Can’t make it'); fill(f, { name: 'Bo', email: 'b@x.com' }); await send(f); expect(screen.getByRole('alert').textContent).toMatch('That event is full.'); expect(f.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Bo');
    cleanup(); vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false }, 404))); render(<PublicEvent slug="gone" />); expect((await screen.findByRole('alert')).textContent).toMatch('This page isn’t up');
  });
  it('opens straight in, with no Concord title card first', () => { expect(isPublicPagePath('/e/party')).toBe(true); for (const p of ['/e/party', '/e/door', '/book/x', '/share/a/b', '/dtu/1']) expect(SHARED_LINK.test(p)).toBe(true); for (const p of ['/', '/explore', '/lenses/events', '/earth/']) expect(SHARED_LINK.test(p)).toBe(false); });
});
