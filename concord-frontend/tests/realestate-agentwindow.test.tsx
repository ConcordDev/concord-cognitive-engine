/** Real Estate, the Estate Agent Window: every room pressed as a person would, and money kept off. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React, { useState } from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }, lensRun: (...args: unknown[]) => lensRunMock(...args) }));
vi.mock('next/font/google', () => ({ Petrona: () => ({ variable: 'a' }), Public_Sans: () => ({ variable: 'b' }) }));
vi.mock('next/dynamic', () => ({ default: () => ({ markers, onMarkerClick }: { markers: { label: string }[]; onMarkerClick: (m: unknown) => void }) => <div>{markers.map((m) => <button key={m.label} type="button" onClick={() => onMarkerClick(m)}>pin {m.label}</button>)}</div> }));

import AgentWindow, { type Room } from '@/components/realestate/AgentWindow';
import { rowsFrom } from '@/components/realestate/window/ListingsRoom';
import { plusDays, today } from '@/components/realestate/window/kit';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const monthly = { total: 3052.42, loan: 2452.42, tax: 600, insurance: 0, mortgageInsurance: 0, fees: 0, deposit: 97000, borrowed: 388000, interestOverTerm: 494872.62, notCounted: ['home insurance'] };
const home = (more: Record<string, unknown>) => ({
  id: 'p1', title: 'Brick bungalow', address: '214 Maple Ave', area: 'Beacon', city: 'Beacon', region: 'NY', postalCode: '', price: 485000, prices: [], priceWas: { date: '2026-12-01', price: 500000 }, pricePerSqft: 296, yearlyTax: 7200, monthlyFees: null, monthly,
  beds: 3, baths: 2, sqft: 1640, lotSqft: null, yearBuilt: 1931, kind: 'house', description: '', lat: null, lng: null, foundAs: '', listingUrl: 'https://example.com/1', openHouse: { date: plusDays(today(), 4), startTime: '13:00', endTime: '15:00' }, verdict: 'yes', why: '', sourceType: 'recorded', sourceName: '', sourceDate: null,
  createdAt: '2026-12-20T00:00:00Z', lastCheckedAt: null, stale: false, checkedOn: '2026-12-20', photoUrl: '/a.jpg', photos: [{ id: 'f1', url: '/a.jpg', caption: '', own: true }, { id: 'f2', url: '/b.jpg', caption: '', own: true }], floorPlanUrl: '', notes: [{ id: 'n1', text: 'Quiet street', on: '2026-12-20' }], documentCount: 1, ...more,
});
const data = () => ({
  currency: 'USD', loan: { downPercent: 20, rate: 6.5, termYears: 30, insurance: null, pmiRatePct: null }, staleAfterDays: 30,
  places: [home({}), home({ id: 'p2', title: '', address: '8 Fishkill Rd', area: 'Fishkill', price: 300000, priceWas: null, monthly: { ...monthly, total: 1900 }, verdict: null, stale: true, photoUrl: '', photos: [], notes: [], openHouse: null, lat: 41.5, lng: -73.9, foundAs: '8, Fishkill Road' })],
  byArea: [{ area: 'Beacon', count: 1 }, { area: 'Fishkill', count: 1 }],
  viewings: [{ id: 'v1', listingId: 'p1', listingTitle: 'Brick bungalow', address: '214 Maple Ave', date: today(), time: '09:30', status: 'requested', notes: 'Side door', thoughts: '', seen: false }, { id: 'v2', listingId: 'p2', listingTitle: '8 Fishkill Rd', address: '8 Fishkill Rd', date: '2026-12-01', time: '10:00', status: 'booked', notes: '', thoughts: '', seen: false }],
  offers: [{ id: 'o1', listingId: 'p1', listingTitle: 'Brick bungalow', status: 'draft_recorded', checklist: [{ text: 'Survey read', done: false }], externalSource: null, externalDate: null, notes: '' }],
  documents: [{ id: 'd1', listingId: 'p1', listingTitle: 'Brick bungalow', title: 'Boiler survey', kind: 'survey', url: '', file: { mediaId: 'm1', mime: 'application/pdf', size: 1200 }, recordedAt: '2026-12-20T00:00:00Z' }],
});
let now: ReturnType<typeof data>;
let refuse: Record<string, string>;
const sent = (action: string) => lensRunMock.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
function Shop({ room = 'listings' as Room }) { const [r, setR] = useState<Room>(room); return <AgentWindow room={r} onRoomChange={setR} />; }
const at = async (room?: Room) => { render(<Shop room={room} />); await screen.findByRole('navigation', { name: 'Real Estate rooms' }); };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  now = data(); refuse = {};
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_d: string, action: string, input: Record<string, unknown>) => {
    if (refuse[action]) return Promise.resolve({ data: { ok: false, error: refuse[action] } });
    const place = { ...now.places[0], ...input, id: input.id || 'new' };
    const result = { 'window-list': now, 'place-record': { place }, 'viewing-request': { viewing: { id: 'v9' } }, 'viewing-cancel': { calendar: 'removed' }, 'places-import': { added: 1, deduped: 1, rejected: [{ row: 2, reason: 'address missing' }] } }[action] || {};
    return Promise.resolve({ data: { ok: true, result } });
  });
  global.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ mediaDTU: { id: 'm9' } }) })) as unknown as typeof fetch;
});

describe('Estate Agent Window', () => {
  it('shows asking prices, and offers no way to buy, pay or send', async () => {
    for (const [room, words] of [['listings', /Brick bungalow/], ['compare', /Side by side/], ['places', /On the map/], ['viewings', /Coming up/], ['offers', /does not send offers or take money/], ['documents', /Boiler survey/]] as const) {
      const { unmount } = render(<Shop room={room} />);
      expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: /buy|pay|send offer|checkout|make an offer|get a loan/i })).toBeNull();
      unmount();
    }
  });

  it('one home: price change, monthly cost, what is missing, and the verdict', async () => {
    await at(); press('Brick bungalow');
    const sheet = screen.getByRole('article', { name: 'Brick bungalow' });
    expect(within(sheet).getByText('$485,000')).toBeTruthy();
    expect(within(sheet).getByText(/Down \$15,000 since/)).toBeTruthy();
    expect(within(sheet).getByText('$3,052.42')).toBeTruthy();
    expect(within(sheet).getByText(/Not counted yet: home insurance/)).toBeTruthy();
    // The headline itself says what the monthly figure leaves out.
    expect(within(sheet).getByText(/a month, before home insurance/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Rule out' }));
    await waitFor(() => expect(sent('place-verdict')).toEqual([{ id: 'p1', verdict: 'no' }]));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Photo 2' })).toBeTruthy());
    fireEvent.click(within(sheet).getByRole('button', { name: 'Photo 2' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Use in the window' }));
    await waitFor(() => expect(sent('place-photo-change')).toEqual([{ id: 'p1', photoId: 'f2' }]));
    await screen.findByText('That photo is now in the window.');
    type('New note', 'New boiler'); press('Add note');
    await waitFor(() => expect(sent('notes-save')).toEqual([{ listingId: 'p1', text: 'New boiler' }]));
    fireEvent.click(screen.getByRole('button', { name: 'Take out Brick bungalow' }));
    expect(sent('place-delete')).toEqual([]);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Yes, take out Brick bungalow' }) as HTMLButtonElement).disabled).toBe(false));
    press('Yes, take out Brick bungalow');
    await waitFor(() => expect(sent('place-delete')).toEqual([{ id: 'p1' }]));
  });

  it('photos upload privately, and a refused save is said plainly', async () => {
    await at(); press('Brick bungalow');
    const file = new File(['x'], 'front.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Choose photos'), { target: { files: [file] } });
    await screen.findByText(/1 photo added. Only you can see it/);
    expect(String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('privacy=private');
    expect(sent('place-photo-add')).toEqual([{ id: 'p1', mediaId: 'm9' }]);
    refuse['place-record'] = 'The asking price must be a number in range, or left blank.';
    press('Change'); type('Asking price', '5'); press('Save changes');
    expect((await screen.findByRole('alert')).textContent).toMatch(/asking price must be a number/);
    expect((screen.getByLabelText('Asking price') as HTMLInputElement).value).toBe('5');
  });

  it('a home can be deleted from its sheet after a confirm, with what goes with it named', async () => {
    await at(); press('Brick bungalow');
    press('Delete Brick bungalow');
    expect(sent('place-delete')).toEqual([]);
    expect(screen.getByText(/photos, notes, viewings, offers and papers go with it/)).toBeTruthy();
    press('Yes, delete Brick bungalow');
    await waitFor(() => expect(sent('place-delete')).toEqual([{ id: 'p1' }]));
    expect(await screen.findByText('Brick bungalow was deleted.')).toBeTruthy();
  });

  it('search, filters and order change the cards; an old listing asks to be checked', async () => {
    await at();
    const cards = () => screen.getAllByRole('button', { pressed: true }).concat(screen.queryAllByRole('button', { pressed: false })).map((b) => b.getAttribute('aria-label')).filter((n) => n && /bungalow|Fishkill/.test(n));
    type('Search your homes', 'fishkill'); expect(cards()).toEqual(['8 Fishkill Rd']);
    expect(screen.getByText(/Is it still for sale/)).toBeTruthy(); press('Yes, still for sale');
    await waitFor(() => expect(sent('place-record')).toEqual([{ id: 'p2', markChecked: true }]));
    type('Search your homes', 'castle'); press('Show them all');
    type('Show', 'yes'); expect(cards()).toEqual(['Brick bungalow']);
    type('Show', ''); type('Order', 'price'); type('Area', 'Fishkill'); expect(cards()).toEqual(['8 Fishkill Rd']);
  });

  it('the loan is saved as you type, and a refusal is shown', async () => {
    await at('compare');
    refuse['loan-save'] = 'The interest rate must be between 0 and 30, or left blank.';
    type('Interest rate, %', '65');
    expect((await screen.findByRole('alert')).textContent).toMatch(/between 0 and 30/);
    refuse = {}; type('Interest rate, %', '7');
    await waitFor(() => expect(sent('loan-save').at(-1)).toMatchObject({ rate: '7', downPercent: '20' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    const row = screen.getByRole('row', { name: /Cost a month/ });
    expect(within(row).getByText('Lowest').closest('td')?.textContent).toContain('$1,900');
  });

  it('no cheapest is named when the homes were not costed the same way', async () => {
    now.places[1].monthly = { ...monthly, total: 1900, notCounted: ['property tax', 'home insurance'] };
    await at('compare');
    expect(within(screen.getByRole('row', { name: /Cost a month/ })).queryByText('Lowest')).toBeNull();
  });

  it('pins: finds one, opens one, and says why a lookup failed', async () => {
    await at('places');
    refuse['place-find'] = 'OpenStreetMap does not know that address. Check the spelling, or add the city.';
    press('Find Brick bungalow on the map');
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not know that address/);
    refuse = {}; press('Find Brick bungalow on the map');
    await screen.findByText(/1 home on the map/);
    press('Remove the pin for 8 Fishkill Rd');
    await waitFor(() => expect(sent('place-find').at(-1)).toEqual({ id: 'p2', clear: true }));
    press('pin 8 Fishkill Rd, $300,000');
    expect(await screen.findByRole('article', { name: '8 Fishkill Rd' })).toBeTruthy();
  });

  it('viewings: planned into Calendar, kept here if Calendar refuses, cancelled, and written up', async () => {
    await at('viewings');
    press('Plan to go');
    expect((screen.getByLabelText('Time') as HTMLInputElement).value).toBe('13:00');
    press('Plan it'); await screen.findByText(/Planned and in your Calendar/);
    refuse['viewing-confirm'] = 'Calendar is not available right now, so the viewing is kept here only.';
    press('Plan it'); await screen.findByText(/^Planned: .*kept here only/);
    press('Cancel the viewing of Brick bungalow'); await screen.findByText(/taken out of your Calendar/);
    type('What you thought of 8 Fishkill Rd', 'Small kitchen'); press('Save');
    await waitFor(() => expect(sent('viewing-thoughts')).toEqual([{ id: 'v2', thoughts: 'Small kitchen', seen: true }]));
  });

  it('offers: a list to tick, never sent by Concord', async () => {
    await at('offers');
    fireEvent.click(screen.getByLabelText('Survey read', { selector: 'input' }));
    await waitFor(() => expect(sent('offer-record')).toEqual([{ id: 'o1', checklist: [{ text: 'Survey read', done: true }] }]));
    type('Where it stands', 'submitted_recorded'); type('Who you sent it through', 'My agent');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
    press('Save');
    await waitFor(() => expect(sent('offer-record')[1]).toMatchObject({ status: 'submitted_recorded', externalSource: 'My agent' }));
    await screen.findByText('Saved.'); press('Start a list');
    await waitFor(() => expect(sent('offer-record')[2]).toMatchObject({ listingId: 'p2' }));
    expect(JSON.stringify(sent('offer-record'))).not.toMatch(/amount/);
  });

  it('papers: a file opens from private storage, and a link can be kept', async () => {
    await at('documents');
    expect(screen.getByRole('link', { name: 'Boiler survey' }).getAttribute('href')).toBe('/api/media/m1/stream');
    fireEvent.change(screen.getByLabelText('Choose files'), { target: { files: [new File(['x'], 'plan.pdf', { type: 'application/pdf' })] } });
    await screen.findByText(/1 file kept for Brick bungalow/);
    press('Add a paper for 8 Fishkill Rd'); type('Name', 'Deeds'); type('Or a link to it', 'https://example.com/deeds'); press('Keep the link');
    await waitFor(() => expect(sent('document-record').at(-1)).toMatchObject({ listingId: 'p2', title: 'Deeds', url: 'https://example.com/deeds' }));
  });

  it('first home and spreadsheets', async () => {
    now.places = []; now.byArea = [];
    await at();
    type('Address', '1 A St'); type('Asking price', '250000'); press('Put it in the window');
    await waitFor(() => expect(sent('place-record')[0]).toMatchObject({ address: '1 A St', price: '250000' }));
    expect(rowsFrom('Address,Price,Sq Ft,Notes\r\n"1 A St, Beacon","$250,000",900,x\n')).toEqual([{ address: '1 A St, Beacon', price: '250000', sqft: '900' }]);
    await screen.findByText(/is in the window/); press('Or add a spreadsheet');
    const csv = Object.assign(new File(['x'], 'a.csv'), { text: () => Promise.resolve('Street,Price\n1 A St,5\n') });
    fireEvent.change(screen.getByLabelText('File'), { target: { files: [csv] } }); type('Where the list came from', 'Mine'); fireEvent.submit(screen.getByLabelText('File').closest('form')!);
    await screen.findByText(/1 home added. 1 already here. Left out: row 3 \(address missing\)/);
    expect(sent('places-import')).toEqual([{ sourceName: 'Mine', rows: [{ address: '1 A St', price: '5' }] }]);
  });

  it('says when the homes would not load, and tries again', async () => {
    refuse['window-list'] = 'STATE unavailable';
    render(<Shop />);
    await screen.findByText(/would not load/); refuse = {}; press('Try again');
    expect(await screen.findByRole('button', { name: 'Brick bungalow' })).toBeTruthy();
  });

  it('the app list describes it truthfully', () => {
    const m = LENS_MANIFESTS.find((x) => x.domain === 'realestate')!;
    expect(m.dataTier).toBe('REAL_WORKSPACE');
    expect(m.actions).not.toEqual(expect.arrayContaining(['avm-estimate']));
    expect(JSON.stringify(m.emptyState)).not.toMatch(/no prices/);
  });
});
