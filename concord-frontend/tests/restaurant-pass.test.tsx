import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const lensRun = vi.hoisted(() => vi.fn());
const guest = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/api/client', () => ({ lensRun }));
vi.mock('@/lib/guest', () => ({ useGuest: () => guest.on }));
vi.mock('@/components/threads/WorkThread', () => ({ WorkThread: ({ on }: { on: string }) => <i data-testid="thread">{on}</i> }));

import ThePass from '@/components/restaurant/ThePass';
import GuestPage from '@/components/restaurant/pass/GuestPage';
import { csvRows } from '@/components/restaurant/pass/PageRoom';
import { plusDays, today } from '@/components/restaurant/pass/kit';

const now = today();
const dish = (id: string, name: string, more = {}) => ({ id, name, kind: 'food', section: 'Mains', price: 24, plateCost: 6.58, foodCostPct: 27.42, costStatus: 'on-target', targetFoodCostPct: 30, suggestedPrice: 21.93, margin: 17.42, allergenStatus: 'declared', allergens: ['fish', 'milk'], lines: [{ name: 'Salmon', stockId: 'k1', qty: 6, unit: 'oz', costUnit: 'lb', costFrom: 'stock', costPerUnit: 14, yieldPct: 85, lineCost: 6.18 }], unknownCostLines: [], quadrant: 'star', nutrition: { kcal: 610, source: 'USDA' }, salesCount: 80, ...more });
const booking = (id: string, guestName: string, status: string, more = {}) => ({ id, guest: guestName, partySize: 2, date: now, time: '19:00', tableId: null, status, source: 'host', notes: '', calendar: null, ...more });
const stock = (id: string, name: string, more = {}) => ({ id, name, supplierId: 's1', qty: 2, unit: 'lb', par: 10, caseSize: 6, costPerUnit: 14, expiryDate: plusDays(now, 1), storage: 'Walk-in', countedAt: now, flags: ['below-par'], ...more });
const full = () => ({
  date: now, settings: { name: 'Test Bistro', currency: 'USD', targetFoodCostPct: 30, hours: 'Tue to Sat', address: '1 Test St', cuisine: 'Test', published: true, pageId: 'pg1', weekSales: 9000, weekSalesBasis: 'till' },
  dishes: [dish('d1', 'Salmon'), dish('d2', 'Steak', { costStatus: 'over-target', foodCostPct: 41, quadrant: 'plowhorse', salesCount: 90, margin: 9 }), dish('d3', 'Risotto', { quadrant: 'puzzle', salesCount: 10, margin: 20, allergenStatus: 'none-declared', allergens: [] }), dish('d4', 'Soup', { quadrant: 'dog', salesCount: 5, margin: 2, allergenStatus: 'unknown', allergens: [] }), dish('d5', 'Special', { price: 12, plateCost: null, foodCostPct: null, costStatus: 'unknown', unknownCostLines: ['Truffle'], quadrant: null, salesCount: null, margin: null, suggestedPrice: null, nutrition: null })],
  tables: [{ id: 't1', label: '1', seats: 2, section: 'Main', status: 'free', bookingId: null }, { id: 't2', label: '2', seats: 6, section: 'Main', status: 'needs-clearing', bookingId: null }, { id: 't3', label: '3', seats: 4, section: 'Patio', status: 'occupied', bookingId: 'b3' }, { id: 't4', label: '4', seats: 4, section: 'Patio', status: 'out-of-service', bookingId: null }],
  bookings: [booking('b1', 'Ana', 'requested', { source: 'guest-request', notes: 'Nut allergy' }), booking('b2', 'Ben', 'accepted', { tableId: 't1' }), booking('b3', 'Cy', 'seated', { tableId: 't3' }), booking('b4', 'Di', 'cancelled')], allBookings: [{}],
  waitlist: [{ id: 'w1', guest: 'Eli', partySize: 3, quotedWaitMin: 20, joinedAt: now }], suppliers: [{ id: 's1', name: 'Hudson', contactNote: 'Text by 4' }],
  stock: [stock('k1', 'Salmon fillet'), stock('k2', 'Rice', { flags: [], qty: 20, expiryDate: null, storage: '' })],
  purchaseOrders: [{ id: 'p1', supplierId: 's1', status: 'draft', createdAt: now, lines: [{ stockId: 'k1', name: 'Salmon fillet', unit: 'lb', caseSize: 6, cases: 2, qtyOrdered: 12, receivedQty: 4, costPerUnit: 14 }] }, { id: 'p2', supplierId: null, status: 'received', createdAt: now, lines: [{ stockId: 'k2', name: 'Rice', unit: 'lb', caseSize: null, cases: null, qtyOrdered: 5, receivedQty: 5, costPerUnit: null }] }],
  prepLists: [{ id: 'l1', date: now, covers: 40, status: 'open', doneCount: 1, tasks: [{ name: 'Portion salmon', station: 'Hot line', qtyPerCover: 0.5, unit: 'ea', scaledQty: 20, done: true }, { name: 'Pick herbs', station: 'Larder', qtyPerCover: null, unit: '', scaledQty: null, done: false }] }, { id: 'l0', date: plusDays(now, -1), covers: 30, status: 'done', doneCount: 1, tasks: [{ name: 'Make stock', station: 'Hot line', qtyPerCover: 0.2, unit: 'l', scaledQty: 6, done: true }] }],
  shifts: [{ id: 'h1', staffName: 'Ines', station: 'Hot line', date: now, start: '14:00', end: '23:00', hours: 9, ratePerHour: null, labourCost: null }], temps: [{ id: 'm1', area: 'Walk-in', kind: 'cold', tempF: 46, flag: 'out', date: now }, { id: 'm2', area: 'Soup', kind: 'hot', tempF: 150, flag: 'in-range', date: now }],
  reviews: [{ id: 'r1', guest: 'Flo', rating: 5, text: 'Lovely', byGuest: true, verifiedVisitBasis: 'Visited', reply: null }, { id: 'r2', guest: 'Gus', rating: 3, text: 'Fine', verifiedVisitBasis: 'Typed in by the restaurant', reply: { text: 'Thanks' } }],
  tonight: { covers: 4, requestedCovers: 2, tablesTotal: 4, tablesOccupied: 1, tablesFree: 1, seatsTotal: 16 },
  tickets: [['booking', 'b1', 'Ana, 2 at 19:00'], ['purchase-order', 'p1', 'Hudson'], ['prep', 'l1', 'Prep for 40'], ['review', 'r1', '5 of 5'], ['plate-cost', 'd2', 'Steak']].map(([kind, refId, title]) => ({ id: `t_${refId}`, kind, refId, title, detail: `About ${title}` })),
  spiked: [{ id: 'x1', detail: 'Prep finished for 30 covers' }], audit: [{ id: 'x1', at: now, detail: '' }], reviewsSummary: { count: 1, average: 5, basis: '' },
  schedule: { weekStart: plusDays(now, -2), weekEnd: plusDays(now, 4), shifts: 1, hours: 9, labourCostKnown: 0, shiftsWithoutRate: 1, labourPct: null, basis: '' },
  waste: { entries: [{ id: 'q1', item: 'Lemons', qty: 4, unit: 'ea', reason: 'spoilage', costImpact: 1.6, date: now }], totalsByUnit: { ea: 4 }, totalCostImpact: 1.6 }, allergens: ['milk', 'fish', 'peanut'],
});
type B = ReturnType<typeof full>;
const bare = (): B => ({ ...full(), dishes: [], tables: [], bookings: [], allBookings: [], waitlist: [], suppliers: [], stock: [], purchaseOrders: [], prepLists: [], shifts: [], temps: [], reviews: [], tickets: [], spiked: [], audit: [], settings: { ...full().settings, name: '', published: false, weekSales: null as unknown as number }, reviewsSummary: { count: 0, average: null as unknown as number, basis: '' }, waste: { entries: [], totalsByUnit: {} as B['waste']['totalsByUnit'], totalCostImpact: 0 } });

let board: B; let refuse: string | null; let extra: Record<string, unknown>;
const ok = (result: unknown) => ({ data: { ok: true, result } });
beforeEach(() => {
  board = full(); refuse = null; extra = {}; guest.on = false; lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, name: string) => {
    if (name === 'pass-board') return ok(board);
    if (name === 'pass-sample') return ok({ board, result: extra });
    if (refuse) return { data: { ok: false, error: refuse } };
    return ok({ note: 'Done here.', ...extra });
  });
});
const sent = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string, at: HTMLElement = document.body) => fireEvent.change(within(at).getByLabelText(label), { target: { value } });
const room = async (r: string) => { render(<ThePass />); await screen.findByRole('navigation'); press(r); };

describe('The Pass', () => {
  it('hangs what needs someone on the rail, and each ticket opens the right place', async () => {
    render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Booking: Ana, 2 at 19:00. Answer it' }));
    expect(screen.getByRole('button', { name: 'Accept Ana' })).toBeTruthy();
    expect(screen.getByTestId('thread').textContent).toBe('restaurant.booking:b1');
  });

  it('finds a ticket, and reads back what is on the spike', async () => {
    render(<ThePass />);
    fireEvent.change(await screen.findByLabelText('Find a ticket'), { target: { value: 'hudson' } });
    expect(screen.queryByText('Ana, 2 at 19:00')).toBeNull(); expect(screen.getByText('Hudson')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Find a ticket'), { target: { value: 'zzz' } }); expect(screen.getByText('No ticket matches that.')).toBeTruthy();
    press(/The spike: 1 job finished/); expect(screen.getByText('Prep finished for 30 covers')).toBeTruthy();
  });

  it('starts an empty restaurant with somewhere to go, and a sample to look around', async () => {
    board = bare(); render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Look around a sample first' }));
    await screen.findByText('This is a sample restaurant.');
    press('Back to mine'); await screen.findByRole('button', { name: 'Set up the floor' });
  });

  it('opens the sample for a visitor and replays every step they took', async () => {
    guest.on = true; render(<ThePass />); await screen.findByText('This is a sample restaurant.');
    expect(screen.getByRole('link', { name: 'Open your own, free' }).getAttribute('href')).toContain('register');
    press('Floor'); press('Seat Eli'); await screen.findByText('Eli is seated.'); press('Eli left'); await screen.findByText('Eli left.');
    const last = sent('pass-sample').at(-1) as { steps: { action: string; input: unknown }[] };
    expect(last.steps.map((s) => s.input)).toEqual([{ id: 'w1', to: 'seated' }, { id: 'w1', to: 'left' }]);
    expect(sent('pass-waitlist-transition')).toEqual([]); expect(screen.queryByTestId('thread')).toBeNull();
  });

  it('says why something did not save and keeps what was typed', async () => {
    await room('Floor'); refuse = 'Table 1 is already booked.'; press('Add a walk-in');
    const form = screen.getByRole('form', { name: 'Add a walk-in' }); type('Name', 'Hal', form); fireEvent.submit(form);
    expect((await screen.findByRole('alert')).textContent).toBe('Table 1 is already booked.');
    expect((within(form).getByLabelText('Name') as HTMLInputElement).value).toBe('Hal');
  });

  it('offers another try when the pass will not open', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'No connection.' } }); render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' })); await screen.findByRole('navigation');
  });

  it('moves to another day', async () => {
    render(<ThePass />); fireEvent.click(await screen.findByRole('button', { name: 'Day after' }));
    await waitFor(() => expect(sent('pass-board').at(-1)).toMatchObject({ date: plusDays(now, 1) }));
    fireEvent.change(screen.getByLabelText(/Service date/), { target: { value: plusDays(now, 3) } }); press('Day before');
    await waitFor(() => expect(sent('pass-board').at(-1)).toMatchObject({ date: plusDays(now, 2) }));
  });
});

describe('Floor', () => {
  it('works a booking from asked for to finished, asking twice before turning anyone away', async () => {
    await room('Floor');
    fireEvent.change(screen.getByLabelText('Table for Ana'), { target: { value: 't1' } }); press('Accept Ana'); await screen.findByText('Ana has a booking.');
    press('Turn down Ana'); expect(sent('pass-booking-transition')).toHaveLength(1); press('Yes, turn down Ana'); await screen.findByText('Ana was turned down.');
    press('Seat Ben'); await screen.findByText('Ben is seated.'); press('Put Ben in Calendar'); await screen.findByText('Done here.'); press('Ben did not come'); await screen.findByText('Ben did not come.');
    press('Cy has finished'); await screen.findByText('Table 3 needs clearing.');
    expect(sent('pass-booking-transition').map((x) => [x.bookingId, x.to])).toEqual([['b1', 'accepted'], ['b1', 'cancelled'], ['b2', 'seated'], ['b2', 'no-show'], ['b3', 'completed']]);
    expect(sent('pass-booking-transition')[0].tableId).toBe('t1');
  });

  it('clears tables, takes them out of use and brings them back', async () => {
    await room('Floor');
    for (const [table, act] of [[/Table 2,/, 'Cleared'], [/Table 1,/, 'Take out of use'], [/Table 4,/, 'Back in use']] as const) { press(table); press(act); await waitFor(() => expect(screen.getByRole('button', { name: act }).hasAttribute('disabled')).toBe(false)); }
    expect(sent('pass-table-save').map((x) => [x.id, x.status])).toEqual([['t2', 'free'], ['t1', 'out-of-service'], ['t4', 'free']]);
  });

  it('adds tables and bookings', async () => {
    await room('Floor'); press('Add a table'); const t = screen.getByRole('form', { name: 'Add a table' }); type('Number or name', '9', t); fireEvent.submit(t); await screen.findByText('Table added.');
    press('Add a booking'); const f = screen.getByRole('form', { name: 'Add a booking' }); type('Guest', 'Jo', f); type('How many', '5', f); fireEvent.submit(f); await screen.findByText(/In the book/);
    expect(sent('pass-table-save')[0]).toMatchObject({ label: '9', seats: 4 }); expect(sent('pass-booking-create')[0]).toMatchObject({ guest: 'Jo', partySize: 5, date: now, time: '19:00' });
  });
});

describe('Menu & Costs', () => {
  it('says what each dish costs, contains and earns, and never guesses', async () => {
    await room('Menu & Costs');
    expect(screen.getByText('Cost not known: Truffle')).toBeTruthy(); expect(screen.getByText('Allergens not declared yet. Ask the kitchen.')).toBeTruthy(); expect(screen.getByText(/None of the listed allergens declared/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Salmon/ })); expect(screen.getByText(/at your stock price/)).toBeTruthy(); expect(screen.getByText(/Sells well and earns well/)).toBeTruthy();
    press('Remove Salmon'); press('Keep'); press('Remove Salmon'); press('Yes, remove Salmon'); await waitFor(() => expect(sent('pass-dish-delete')[0]).toMatchObject({ id: 'd1' }));
  });

  it('costs a dish from the shelves and from typed prices', async () => {
    await room('Menu & Costs'); press('Cost a dish'); const f = screen.getByRole('form', { name: 'Cost a dish' });
    type('Dish', 'Fish pie', f); type('Price', '18.5', f); type('From', 'k1', f); type('Amount', '8', f); press('Add an ingredient');
    fireEvent.change(within(f).getAllByLabelText('Name')[0], { target: { value: 'Pastry' } }); fireEvent.change(within(f).getAllByLabelText('Amount')[1], { target: { value: '1' } });
    type('Allergens', 'declared', f); press('Fish'); press('Milk'); press('Milk'); type('Calories', '700', f); type('Worked out from', 'Label', f); fireEvent.submit(f);
    await screen.findByText('Fish pie is costed.');
    expect(sent('pass-dish-save')[0]).toMatchObject({ name: 'Fish pie', price: 18.5, allergens: ['fish'], nutrition: { kcal: 700, source: 'Label' }, lines: [{ name: 'Salmon fillet', stockId: 'k1', qty: 8, unit: 'lb', costPerUnit: null }, { name: 'Pastry', stockId: null, qty: 1 }] });
  });
});

describe('Ordering', () => {
  it('counts stock, drafts what is low and takes in a delivery with new prices', async () => {
    await room('Ordering'); press('Draft what’s low'); await screen.findByText('Done here.'); press('Count Salmon fillet');
    const c = screen.getByRole('form', { name: 'Count stock' }); type('How much now', '5.5', c); fireEvent.submit(c); await screen.findByText('Counted.'); expect(sent('pass-stock-save')[0]).toMatchObject({ id: 'k1', qty: 5.5, par: 10 });
    press('I sent it'); await screen.findByText('Marked as sent.'); press('It arrived'); const d = screen.getByRole('form', { name: 'Take in this delivery' });
    expect((within(d).getByLabelText('Arrived, lb') as HTMLInputElement).value).toBe('8'); type('New price', '15.25', d); fireEvent.submit(d); await screen.findByText('Delivery is on the shelves.');
    expect(sent('pass-po-receive')[0]).toMatchObject({ poId: 'p1', lines: [{ stockId: 'k1', receivedQty: 8, newCostPerUnit: 15.25 }] });
  });

  it('copies an order to send, and logs suppliers, waste and temperatures', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText } });
    await room('Ordering'); press('Copy to send'); await screen.findByRole('button', { name: 'Copied' }); expect(writeText.mock.calls[0][0]).toContain('2 x case of 6 lb Salmon fillet');
    press('Add a supplier'); let f = screen.getByRole('form', { name: 'Add a supplier' }); type('Name', 'Ridge', f); fireEvent.submit(f); await screen.findByText('Supplier added.');
    press('Log waste'); f = screen.getByRole('form', { name: 'Log waste' }); type('What', 'Rice', f); type('How much', '1', f); fireEvent.submit(f); await screen.findByText(/Logged. If it was/);
    press('Log a reading'); f = screen.getByRole('form', { name: 'Log a temperature' }); type('Where', 'Fridge', f); type('Reading', '4', f); type('Scale', 'C', f); fireEvent.submit(f); await screen.findByText('Reading logged.');
    expect(sent('pass-temp-log')[0]).toMatchObject({ area: 'Fridge', tempF: 39.2 }); expect(screen.getByText('46 °F (7.8 °C), too warm')).toBeTruthy();
  });
});

describe('Prep and Schedule', () => {
  it('shows a tick at once, and takes it back when the server refuses', async () => {
    await room('Prep'); refuse = 'That list is closed.'; const herbs = screen.getByLabelText(/Pick herbs/) as HTMLInputElement;
    fireEvent.click(herbs); expect(herbs.checked).toBe(true); await screen.findByText('That list is closed.'); expect(herbs.checked).toBe(false);
  });

  it('ticks a job and writes tomorrow from yesterday’s list', async () => {
    await room('Prep'); fireEvent.click(screen.getByLabelText(/Pick herbs/)); await waitFor(() => expect(sent('pass-prep-toggle')[0]).toMatchObject({ prepId: 'l1', taskIndex: 1, done: true }));
    press(/^Start from/); press('Add another job'); const f = screen.getByRole('form', { name: 'Write a prep list' }); fireEvent.change(within(f).getAllByLabelText('Job')[1], { target: { value: 'Peel' } }); type('Covers to prep for', '50', f); fireEvent.submit(f);
    await screen.findByText('Prep list is on the rail.'); expect(sent('pass-prep-save')[0]).toMatchObject({ covers: 50, tasks: [{ name: 'Make stock', qtyPerCover: 0.2 }, { name: 'Peel' }] });
  });

  it('plans the week, copies the last one, and holds back a share it cannot work out', async () => {
    await room('Schedule'); expect(screen.getByText(/1 shift has no hourly rate/)).toBeTruthy(); expect(screen.getByText('Not known')).toBeTruthy(); press('Copy the week before'); await screen.findByText('Done here.');
    const f = screen.getByRole('form', { name: 'Add a shift' }); type('Who', 'Theo', f); type('Hourly rate', '18', f); fireEvent.submit(f); await screen.findByText('Shift added.'); expect(sent('pass-shift-save')[0]).toMatchObject({ staffName: 'Theo', ratePerHour: 18, start: '15:00' });
    fireEvent.click(screen.getAllByRole('button', { name: /Remove Ines/ })[0]); press(/Yes, remove Ines/); await screen.findByText('Shift removed.');
    press(/change it/); const s = screen.getByRole('form', { name: 'Sales for a week' }); type('Sales', '', s); fireEvent.submit(s); await screen.findByText('Sales saved.'); expect(sent('pass-settings-save')[0]).toMatchObject({ weekSales: null });
    press('Week after'); await waitFor(() => expect(sent('pass-board').at(-1)).toMatchObject({ date: plusDays(now, 7) }));
  });
});

describe('Your Page', () => {
  it('asks before it goes public, shares the link and closes again', async () => {
    board.settings.published = false; await room('Your Page'); press('Publish page'); expect(sent('pass-settings-save')).toEqual([]); press('Not yet'); press('Publish page'); press('Yes, publish');
    await screen.findByText(/open to everyone/); expect(sent('pass-settings-save')[0]).toMatchObject({ published: true });
  });

  it('replies to reviews, saves details, imports and exports', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText } }); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    await room('Your Page'); press('Copy the link'); await screen.findByText('Link copied'); expect(writeText.mock.calls[0][0]).toMatch(/\/lenses\/restaurant\?at=pg1$/);
    let f = screen.getByRole('form', { name: 'Reply to Flo' }); type('Your reply', 'Come again', f); fireEvent.submit(f); await screen.findByText('Your reply is on the page.');
    f = screen.getByRole('form', { name: 'About the restaurant' }); type('Hold a table for, min', '90', f); fireEvent.submit(f); await screen.findByText('Saved.'); expect(sent('pass-settings-save')[0]).toMatchObject({ turnMinutes: 90, currency: 'USD' });
    extra = { content: '{}', filename: 'r.json' }; press('Download everything'); await screen.findByText('Downloaded.'); expect(URL.createObjectURL).toHaveBeenCalled();
    extra = { imported: 1, deduped: 0, rejected: [{ row: 2, reason: 'no date' }] }; press('Paste in a list'); f = screen.getByRole('form', { name: 'Paste in a list' }); type(/Rows/, 'guest,partySize\n"Lee, Ann",2', f); fireEvent.submit(f);
    await screen.findByText(/1 added, 0 already here, 1 not used\. Row 2: no date/); expect(sent('pass-import')[0]).toMatchObject({ kind: 'bookings', rows: [{ guest: 'Lee, Ann', partySize: '2' }] });
    press('Close the page'); await screen.findByText('Your page is closed.');
  });

  it('reads spreadsheet text with commas and quotes in it', () => {
    expect(csvRows('name,price\n"Pie, ""large""",12\nTea,3')).toEqual([{ name: 'Pie, "large"', price: '12' }, { name: 'Tea', price: '3' }]);
  });
});

describe('The page guests get', () => {
  const page = () => ({ name: 'Test Bistro', cuisine: 'Test', hours: 'Tue', address: '1 Test St', currency: 'USD', menu: full().dishes.slice(0, 1), average: 5, yours: false, reviews: [{ id: 'r', rating: 5, text: 'Lovely', on: now, reply: 'Thanks' }], requests: [{ id: 'q1', date: now, time: '19:00', partySize: 2, status: 'accepted', reviewed: false }, { id: 'q2', date: plusDays(now, -3), time: '18:00', partySize: 2, status: 'completed', reviewed: false }] });
  let p: ReturnType<typeof page>;
  beforeEach(() => { p = page(); lensRun.mockImplementation(async (_d: string, name: string) => ok(name === 'pass-page' ? p : { note: 'Sent.' })); });

  it('shows a visitor the menu, and asks for an account only to book', async () => {
    guest.on = true; p.requests = []; render(<GuestPage pageId="pg1" />);
    expect(await screen.findByText('Salmon')).toBeTruthy(); expect(screen.getByRole('link', { name: 'Sign up to ask' })).toBeTruthy(); expect(screen.queryByRole('form')).toBeNull();
  });

  it('asks for a table, cancels one and reviews a visit', async () => {
    render(<GuestPage pageId="pg1" />); let f = await screen.findByRole('form', { name: 'Ask for a table' }); type('Your name', 'Kit', f); fireEvent.submit(f); await screen.findByText('Sent.'); expect(sent('pass-page-request')[0]).toMatchObject({ pageId: 'pg1', guest: 'Kit', partySize: 2 });
    press(/^Cancel/); press(/^Yes, cancel/); await waitFor(() => expect(sent('pass-page-cancel')[0]).toMatchObject({ id: 'q1' }));
    f = screen.getByRole('form', { name: 'Review your visit' }); type('How was it?', 'Great', f); fireEvent.submit(f); await waitFor(() => expect(sent('pass-page-review')[0]).toMatchObject({ id: 'q2', rating: 5, text: 'Great' }));
  });

  it('says so when the page is closed', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'This restaurant’s page is not published.' } }); render(<GuestPage pageId="x" />); expect((await screen.findByRole('alert')).textContent).toMatch(/not published/);
  });
});
