/**
 * Marketplace, The Market Hall. Pins what must stay true: purchases are closed
 * and no price is ever shown; a listing reaches the shelf only after the server
 * confirms; free things can really be got; messages, orders, reviews and codes
 * call the real actions; and a failure is said, never hidden.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: (...a: unknown[]) => post(...a) }, lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'ann', username: 'ann' } }) }));

import MarketHall from '@/components/marketplace/MarketHall';
import { KeyboardProvider } from '@/lib/keyboard';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';
import { codeWords, csv, size, stockWords } from '@/components/marketplace/hall/data';

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let calls: { name: string; input: Row }[];
let refuse: Record<string, string>;
const called = (name: string) => calls.filter((c) => c.name === name).map((c) => c.input);

const listing = (id: string, over: Row = {}): Row => ({ id, title: `Bowl ${id}`, kind: 'physical_good', priceUsd: 0, description: 'Deep bowl', tags: ['bowl'], images: [], files: [], stockQty: 3, status: 'published', createdAt: '2026-12-20T00:00:00Z', ...over });
const shown = (id: string, over: Row = {}): Row => ({ listingId: id, sellerId: 'bo', shopName: 'Kiln Lane', title: `Jug ${id}`, kind: 'physical_good', priceUsd: 0, description: 'A jug', tags: ['jug'], images: ['/api/marketplace/hall/photo/p1', '/api/marketplace/hall/photo/p2'], stockQty: 3, avgRating: 4.5, reviewCount: 1, salesCount: 0, variations: [], files: [], ...over });
const order = (id: string, over: Row = {}): Row => ({ id, number: `O-${id}`, listingId: 'l1', listingTitle: `Bowl ${id}`, listingKind: 'physical_good', qty: 1, buyerId: 'cy', buyerName: 'Cy', buyerAddress: '4 Mill Lane', status: 'paid', paymentStatus: 'free', placedAt: '2026-12-20T00:00:00Z', postBy: '2026-12-26', ...over });

function answer(name: string, input: Row): unknown {
  switch (name) {
    case 'shop-get': return { shop: { id: 's', ownerId: 'ann', name: 'Alder & Clay', active: true, policies: {}, ...db.shop[0] } };
    case 'shop-update': Object.assign(db.shop[0], input); return { shop: db.shop[0] };
    case 'listings-list': return { listings: db.listings.map((l) => ({ ...l })) };
    case 'listings-create': { const l = listing(`n${db.listings.length}`, { ...input, id: `n${db.listings.length}`, status: 'draft' }); db.listings.push(l); return { listing: l }; }
    case 'listings-update': { const l = db.listings.find((x) => x.id === input.id)!; Object.assign(l, input); return { listing: l }; }
    case 'listings-publish': db.listings.find((x) => x.id === input.id)!.status = 'published'; return {};
    case 'listings-unpublish': db.listings.find((x) => x.id === input.id)!.status = 'draft'; return {};
    case 'listings-delete': db.listings = db.listings.filter((x) => x.id !== input.id); return {};
    case 'storefront-browse': { const rows = db.shelf.filter((l) => !input.search || String(l.title).toLowerCase().includes(String(input.search).toLowerCase())); return { listings: rows, total: rows.length, kindCounts: { physical_good: rows.length } }; }
    case 'storefront-shop': return { shop: { name: 'Kiln Lane', policies: { returns: 'Tell us within a week.' } }, listingCount: 1, avgShopRating: 4.5, shopReviewCount: 2, dispatch: [{ id: 'd', name: 'Post', originCountry: 'UK', processingDaysMin: 1, processingDaysMax: 3, regions: ['UK'] }], listings: [{ listingId: 'j1', shippingProfileId: 'd' }] };
    case 'orders-list': return { orders: db.selling }; case 'orders-for-buyer': return { orders: db.getting };
    case 'orders-request-free': { const o = order('new', { sellerId: 'bo', shopName: 'Kiln Lane', listingId: input.listingId, listingTitle: 'Jug' }); db.getting.push(o); return { order: o }; }
    case 'orders-add-to-calendar': return { date: input.date };
    case 'coupons-list': return { coupons: db.codes }; case 'promotions-list': return { promotions: db.old };
    case 'reviews-list': return { reviews: input.sellerId ? [{ id: 'x', reviewerName: 'Di', rating: 4, body: 'Pours well', sellerReply: 'Thanks' }] : db.reviews, avgRating: db.reviews.length ? 4.5 : null, distribution: { 5: 1, 4: 1 } };
    case 'messages-threads': return { threads: db.threads };
    case 'messages-thread-open': return { thread: { id: input.id ?? 't1', subject: 'Bowl', buyerName: 'Cy', messages: [{ id: 'm', from: 'buyer', text: 'Is it food safe?', at: '2026-12-20T10:00:00Z' }] } };
    case 'shipping-profiles-list': return { profiles: db.dispatch }; case 'saved-listings-list': return { saved: db.saved };
    case 'saved-listings-toggle': return { saved: true }; case 'saved-searches-list': return { savedSearches: [{ id: 'k', keyword: 'jug' }] };
    case 'analytics-by-listing': return { listings: db.listings.map((l) => ({ listingId: l.id, title: l.title, status: l.status, views: l.id === 'l1' ? 7 : 0, orders: l.id === 'l1' ? 1 : 0 })) };
    case 'analytics-summary': return { days: input.days, views: 7, visits: 4, orderCount: 1, before: { views: 14, visits: 4, orderCount: 0 }, series: [{ date: '2026-12-22', views: 2, orders: 0 }, { date: '2026-12-23', views: 5, orders: 1 }] };
    case 'search-visibility': return { listings: [{ listingId: 'l1', title: 'Bowl', keywords: [{ keyword: 'ramen bowl', impressions: 6, clicks: 2 }] }] };
    case 'variations-list': return { variations: [] }; case 'variations-set': return { variations: input.variations };
    case 'my-files-list': return { files: [{ dtuId: 'f9', name: 'recipe.pdf', type: 'application/pdf', sizeBytes: 2048, title: '', madeIn: 'art' }] };
    case 'listings-import-retail': return input.preview ? { products: [{ sku: 'A', name: 'Stock mug', stock: 4, here: false }, { sku: 'B', name: 'Old mug', stock: 1, here: true }] } : { added: [{}] };
    case 'ai-optimize-listing': return { issues: ['The description is short.'], suggestedTitle: 'Better bowl', suggestedTags: ['ramen'], suggestedDescription: 'Longer words' };
    default: return {};
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  db = { shop: [{}], listings: [listing('l1'), listing('l2', { title: 'Priced plate', priceUsd: 4321, stockQty: null }), listing('d1', { title: 'Draft vase', status: 'draft', stockQty: 0 })], shelf: [shown('j1')], selling: [], getting: [], codes: [], old: [], reviews: [], threads: [], dispatch: [{ id: 'd', name: 'Post', processingDaysMin: 1, processingDaysMax: 3, zones: [{ region: 'UK', rateUsd: 5, additionalItemUsd: 1 }] }], saved: [] };
  calls = []; refuse = {};
  lensRun.mockReset(); post.mockReset(); post.mockResolvedValue({ data: { ok: true } });
  lensRun.mockImplementation(async ({ name, input }: { name: string; input: Row }) => { calls.push({ name, input }); return refuse[name] ? { data: { ok: false, error: refuse[name] } } : { data: { ok: true, result: answer(name, input) } }; });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ dtuId: 'up1' }) })));
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
});

const show = async (room?: string) => {
  const r = render(<KeyboardProvider><MarketHall /></KeyboardProvider>);
  await screen.findByText('Alder & Clay');
  if (room) fireEvent.click(within(screen.getByRole('navigation', { name: 'Market Hall' })).getByRole('button', { name: new RegExp(`^${room}`) }));
  return r;
};
const click = (name: string | RegExp, i = 0) => fireEvent.click(screen.getAllByRole('button', { name })[i]);
const type = (label: string | RegExp, value: string, i = 0) => fireEvent.change(screen.getAllByLabelText(label)[i], { target: { value } });

describe('money is closed', () => {
  it('says so, offers no way to pay, and never shows a price', async () => {
    const { container } = await show();
    expect(screen.getByText('Purchases are not open yet — listings and orders are a record here. Free listings stay free.')).toBeInTheDocument();
    for (const room of ['Listings', 'Orders', 'Analytics', 'Promotions', 'Reviews', 'Messages', 'Shop']) {
      click(new RegExp(`^${room}`));
      await act(async () => {});
      expect(container.textContent).not.toMatch(/4321|\$|checkout|\bcart\b|royalt|commission|payout/i);
      expect(screen.queryByRole('button', { name: /buy|cart|checkout|pay\b/i })).toBeNull();
    }
  });
  it('a priced listing explains itself instead of offering a button', async () => {
    db.shelf = [shown('j1', { priceUsd: 60 })];
    await show(); click(/Jug j1/);
    expect(await screen.findByText(/cannot be bought/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /free$/i })).toBeNull();
  });
  it('the manifest offers no buy action', () => {
    const m = LENS_MANIFESTS.find((x) => x.domain === 'marketplace')!;
    expect(m.actions).not.toContain('buy');
    expect(JSON.stringify(m)).not.toMatch(/royalt|commission/i);
  });
});

describe('the hall', () => {
  it('opens a listing, sends an order with an address, and shows it is on its way', async () => {
    await show(); click(/Jug j1/);
    expect(await screen.findByText(/Sent within 1 to 3 days from UK, to UK/)).toBeInTheDocument();
    expect(called('analytics-track-view')).toEqual([{ listingId: 'j1', sellerId: 'bo', uniqueVisit: true }]);
    click('Photo 2'); click('Have one sent, free');
    type('Your name', 'Ann Lee'); type(/^Send it to/, '9 Kiln Row'); click('Send my order');
    expect(await screen.findByText('Kiln Lane has your order.')).toBeInTheDocument();
    expect(called('orders-request-free')[0]).toMatchObject({ listingId: 'j1', qty: 1, name: 'Ann Lee', address: '9 Kiln Row' });
    expect(screen.getByText('The shop is getting yours ready')).toBeInTheDocument();
  });
  it('keeps the form and gives the reason when the server refuses', async () => {
    refuse['orders-request-free'] = 'only 1 left';
    await show(); click(/Jug j1/); click('Have one sent, free'); type('Your name', 'Ann'); type(/^Send it to/, '9 Kiln Row'); click('Send my order');
    expect(await screen.findByRole('alert')).toHaveTextContent('Only 1 left');
    expect(screen.getByLabelText('Your name')).toHaveValue('Ann');
  });
  it('asks for an option first', async () => {
    db.shelf = [shown('j1', { variations: [{ id: 'v1', optionName: 'Colour', optionValue: 'Sage', stockQty: 1 }, { id: 'v2', optionName: 'Colour', optionValue: 'Oat', stockQty: 0 }] })];
    await show(); click(/Jug j1/);
    expect(screen.getByRole('button', { name: 'Choose a colour first' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Oat, none left' })).toBeDisabled();
    click('Sage'); expect(screen.getByRole('button', { name: 'Have one sent, free' })).toBeEnabled();
  });
  it('asks the shop, saves, and reports to moderators', async () => {
    await show(); click(/Jug j1/); click('Ask the shop'); type('Your question', 'Is it lead free?'); click('Send');
    await waitFor(() => expect(called('messages-ask')[0]).toEqual({ sellerId: 'bo', listingId: 'j1', text: 'Is it lead free?' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    click('Save'); await screen.findByText(/^Saved\. /);
    click('Report'); click('Send report');
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/moderation/report', { contentId: 'j1', contentType: 'marketplace_listing', category: 'copyright', reason: 'It copies someone.' }));
  });
  it('searches, records what was shown once, and clears', async () => {
    await show(); type('Search the hall', 'jug');
    await waitFor(() => expect(called('search-impression')[0]).toEqual({ keyword: 'jug', listingIds: ['j1'] }), { timeout: 3000 });
    type('Search the hall', 'zebra');
    expect(await screen.findByText('Nothing on the shelves matches')).toBeInTheDocument();
    click('Clear filters'); await screen.findByRole('button', { name: /Jug j1/ });
    fireEvent.click(screen.getByLabelText('Free only'));
    await waitFor(() => expect(called('storefront-browse').at(-1)).toMatchObject({ freeOnly: true }));
  });
  it('lists what is waiting, the person first', async () => {
    db.selling = [order('1')]; db.threads = [{ id: 't1', subject: 'Bowl', withName: 'Cy', role: 'seller', live: true, unread: true, messageCount: 1 }];
    await show();
    expect(screen.getByText('1 order to send')).toBeInTheDocument(); expect(screen.getByText('1 conversation waiting for you')).toBeInTheDocument();
    click('Open'); expect(await screen.findByText('4 Mill Lane')).toBeInTheDocument();
  });
});

describe('your listings', () => {
  it('a draft reaches the shelf only when the server confirms', async () => {
    refuse['listings-publish'] = 'that wording is not allowed';
    await show('Listings'); click(/^Draft vase/); click('Publish listing');
    expect(await screen.findByRole('alert')).toHaveTextContent('That wording is not allowed');
    expect(screen.queryByText(/is on the shelf\.$/)).toBeNull();
    refuse = {}; await waitFor(() => expect(screen.getByRole('button', { name: 'Publish listing' })).toBeEnabled()); click('Publish listing');
    expect(await screen.findByText('Draft vase is on the shelf.')).toBeInTheDocument();
    expect(screen.getByText('No drafts.')).toBeInTheDocument();
  });
  it('saves a blank stock box as not counted, with photo, options and dispatch', async () => {
    await show('Listings'); click('New listing');
    type('What is it called', 'New mug'); type(/^Words people/, 'mug, tea'); type('How it is sent', 'd');
    fireEvent.change(document.querySelector('input[accept*="image"]')!, { target: { files: [new File(['x'], 'mug.png', { type: 'image/png' })] } });
    await screen.findByText(/mug.png is stored/);
    click('Add an option'); type('Colour 1', 'Sage'); click('Save draft');
    await screen.findByText(/Saved in the back room/);
    expect(called('listings-create')[0]).toMatchObject({ title: 'New mug', stockQty: null, priceUsd: 0, tags: ['mug', 'tea'], images: ['/api/marketplace/hall/photo/up1'], shippingProfileId: 'd' });
    expect(called('variations-set')[0]).toMatchObject({ variations: [{ optionValue: 'Sage', stockQty: null }] });
  });
  it('leaving just after publishing cancels the highlight timer', async () => {
    const { unmount } = await show('Listings'); click(/^Draft vase/);
    const set = vi.spyOn(globalThis, 'setTimeout'), clear = vi.spyOn(globalThis, 'clearTimeout');
    try {
      click('Publish listing'); await screen.findByText('Draft vase is on the shelf.');
      await waitFor(() => expect(set.mock.calls.some((c) => c[1] === 2600)).toBe(true));
      const timer = set.mock.results[set.mock.calls.findIndex((c) => c[1] === 2600)].value;
      unmount();
      expect(clear.mock.calls.map((c) => c[0])).toContain(timer);
    } finally { set.mockRestore(); clear.mockRestore(); }
  });

  it('a free download cannot be published without its file, which can come from elsewhere in Concord', async () => {
    await show('Listings'); click('New listing'); type('What is it called', 'Recipe'); type('Kind', 'digital_download');
    expect(screen.getByRole('button', { name: 'Publish listing' })).toBeDisabled();
    click('Choose from my files', 1); fireEvent.click(await screen.findByRole('button', { name: /recipe.pdf/ }));
    click('Publish listing'); await screen.findByText('Recipe is on the shelf.');
    expect(called('listings-create')[0]).toMatchObject({ files: [{ dtuId: 'f9' }] });
  });
  it('suggestions fill the form only when used', async () => {
    await show('Listings'); click(/^Bowl l1/); click('Suggest improvements'); await screen.findByText(/Written by AI/);
    expect(screen.getByLabelText('What is it called')).toHaveValue('Bowl l1');
    click('Use'); expect(screen.getByLabelText('What is it called')).toHaveValue('Better bowl');
  });
  it('takes one off the shelf, and asks before deleting', async () => {
    await show('Listings'); click(/^Bowl l1/); click('Take off the shelf'); await screen.findByText('Bowl l1 is in the back room.');
    click('Delete'); expect(called('listings-delete')).toHaveLength(0); click('Yes, delete it for good');
    await waitFor(() => expect(called('listings-delete')).toEqual([{ id: 'l1' }]));
  });
  it('brings chosen stock in from Retail', async () => {
    await show('Listings'); click('Bring in from Retail'); fireEvent.click(await screen.findByLabelText('Stock mug'));
    expect(screen.getByLabelText('Old mug')).toBeDisabled(); click('Bring in 1 product');
    await waitFor(() => expect(called('listings-import-retail').at(-1)).toEqual({ skus: ['A'] }));
  });
  it('tells a seller when a moderator is holding a listing', async () => {
    db.listings[0].held = 'Copied photo'; await show('Listings'); click(/^Bowl l1/);
    expect(screen.getByRole('note')).toHaveTextContent('Nobody can see this listing. Copied photo');
  });
});

describe('orders', () => {
  it('a seller plans the day, sends it, and can close it with a reason', async () => {
    db.selling = [order('1')]; await show('Orders'); click(/^Bowl 1/);
    click('Add to Calendar'); await waitFor(() => expect(called('orders-add-to-calendar')).toEqual([{ id: '1', date: '2026-12-26' }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark as sent' })).toBeEnabled());
    type('Tracking number', 'RM1'); click('Mark as sent'); await waitFor(() => expect(called('orders-mark-shipped')[0]).toMatchObject({ id: '1', trackingNumber: 'RM1' }));
    click('Close this order'); type('Why', 'Cracked'); await waitFor(() => expect(screen.getByRole('button', { name: 'Close order' })).toBeEnabled()); click('Close order');
    await waitFor(() => expect(called('orders-refund')).toEqual([{ id: '1', reason: 'Cracked' }]));
  });
  it('says plainly when the browser blocks the print window', async () => {
    db.selling = [order('1')]; window.open = vi.fn(() => null); await show('Orders'); click(/^Bowl 1/); click('Print a packing slip');
    expect(await screen.findByRole('alert')).toHaveTextContent('Allow pop-ups');
  });
  it('a packing slip cannot run what a shopper typed', async () => {
    const write = vi.fn(); window.open = vi.fn(() => ({ document: { write, close: vi.fn() }, focus: vi.fn(), print: vi.fn() }) as unknown as Window);
    db.selling = [order('1', { buyerName: '<img src=x onerror=alert(1)>' })]; await show('Orders'); click(/^Bowl 1/); click('Print a packing slip');
    await waitFor(() => expect(write).toHaveBeenCalled()); expect(write.mock.calls[0][0]).not.toContain('<img');
  });
  it('a shopper opens files, marks arrival and leaves a review', async () => {
    db.getting = [order('2', { sellerId: 'bo', shopName: 'Kiln Lane', status: 'delivered', files: [{ dtuId: 'f', name: 'a.pdf', type: '', sizeBytes: 1, url: '/api/marketplace/hall/file/f' }] }), order('3', { sellerId: 'bo', shopName: 'Kiln Lane', status: 'shipped', trackingNumber: 'RM9' })];
    await show('Orders'); click(/^Bowl 2/);
    expect(screen.getByRole('link', { name: 'Download a.pdf' })).toHaveAttribute('href', '/api/marketplace/hall/file/f');
    expect(screen.getByRole('button', { name: 'Leave a review' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' })); type('A few words', 'Good'); click('Leave a review');
    await waitFor(() => expect(called('reviews-create')[0]).toMatchObject({ sellerId: 'bo', targetId: 'l1', rating: 4, body: 'Good' }));
    click(/^Bowl 3/); await waitFor(() => expect(screen.getByRole('button', { name: 'It arrived' })).toBeEnabled()); click('It arrived'); await waitFor(() => expect(called('orders-mark-received')).toEqual([{ id: '3' }]));
  });
  it('records a sale made elsewhere', async () => {
    await show('Orders'); click('Record a sale'); type('Who to', 'Rosa'); click('Record it');
    await waitFor(() => expect(called('orders-create')[0]).toMatchObject({ listingId: 'l1', qty: 1, buyerName: 'Rosa' }));
  });
});

describe('the other rooms', () => {
  it('analytics compares with the time before and names the searches', async () => {
    const { container } = await show('Analytics');
    expect(await screen.findByText('50% fewer than the 30 days before')).toBeInTheDocument();
    expect(screen.getByText('ramen bowl')).toBeInTheDocument(); expect(screen.getByText('shown 6 times, opened 2')).toBeInTheDocument();
    fireEvent.mouseEnter(container.querySelectorAll('figure g')[1]); expect(screen.getByText(/5 views, 1 order/)).toBeInTheDocument();
    click('7 days'); await waitFor(() => expect(called('analytics-summary').at(-1)).toEqual({ days: 7 })); click('Save as spreadsheet');
  });
  it('makes, pauses and deletes a code', async () => {
    db.codes = [{ id: 'c', code: 'KILN10', kind: 'percent', amount: 10, active: true }]; db.old = [{ id: 'p', code: 'OLD5', kind: 'percent', amount: 5, active: false }];
    await show('Promotions'); click('Pause'); await waitFor(() => expect(called('coupons-toggle')).toEqual([{ id: 'c' }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled()); click('Turn on'); await waitFor(() => expect(called('promotions-toggle')).toEqual([{ id: 'p' }]));
    type('Code', 'spring 1'); type('Starts', '2027-02-01'); type('Ends', '2027-01-01'); await waitFor(() => expect(screen.getByRole('button', { name: 'Make code' })).toBeEnabled()); click('Make code');
    expect(await screen.findByRole('alert')).toHaveTextContent('ends before it starts'); expect(called('coupons-create')).toHaveLength(0);
  });
  it('replies to a review', async () => {
    db.reviews = [{ id: 'r1', targetType: 'listing', targetId: 'l1', reviewerName: 'Cy', rating: 5, body: 'Lovely', createdAt: '2026-12-20T00:00:00Z' }, { id: 'r2', targetType: 'shop', targetId: 'ann', reviewerName: 'Di', rating: 4, sellerReply: 'Ta' }];
    await show('Reviews'); click('1 without a reply'); expect(screen.queryByText('Di')).toBeNull();
    click('Reply'); type('Your reply', 'Thank you'); click('Post reply'); await waitFor(() => expect(called('reviews-reply')).toEqual([{ id: 'r1', reply: 'Thank you' }]));
  });
  it('reads and answers a message, keeping the draft if it fails', async () => {
    db.threads = [{ id: 't1', subject: 'Bowl', withName: 'Cy', role: 'seller', live: true, unread: true, messageCount: 1, lastText: 'Is it food safe?' }];
    await show('Messages'); click(/^Cy/); expect(await within(screen.getByRole('list', { name: 'Conversation' })).findByText('Is it food safe?')).toBeInTheDocument();
    refuse['messages-send'] = 'wait for a reply before sending more'; type('Write a message', 'Yes'); await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()); click('Send');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait for a reply'); expect(screen.getByLabelText('Write a message')).toHaveValue('Yes');
    expect(screen.queryByLabelText('They said this')).toBeNull();
  });
  it('edits the shop, its dispatch, and hides it', async () => {
    await show(); click('My shop'); type('In a few words', 'Small pots'); click('Save shop');
    await waitFor(() => expect(called('shop-update')[0]).toMatchObject({ tagline: 'Small pots' }));
    click('Edit'); type('Where you send to', 'UK, Europe'); await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()); click('Save');
    await waitFor(() => expect(called('shipping-profiles-save')[0]).toMatchObject({ id: 'd', zones: [{ region: 'UK', rateUsd: 5, additionalItemUsd: 1 }, { region: 'Europe' }] }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hide the shop' })).toBeEnabled()); click('Hide the shop'); expect(await screen.findByText(/^Hidden: nobody/)).toBeInTheDocument();
  });
  it('a shop that cannot load says so and can be tried again', async () => {
    refuse['shop-get'] = 'auth_required'; render(<KeyboardProvider><MarketHall /></KeyboardProvider>);
    expect(await screen.findByText('Sign in first.')).toBeInTheDocument(); expect(await screen.findByRole('button', { name: /Jug j1/ })).toBeInTheDocument();
    click(/^Listings/); refuse = {}; click('Try again'); expect(await screen.findByText('On the shelf')).toBeInTheDocument();
  });
  it('says numbers in words, and keeps spreadsheets safe', () => {
    expect(stockWords({ stockQty: null })).toBe(''); expect(stockWords({ stockQty: 0 })).toBe('None left'); expect(size(2048)).toBe('2 KB');
    expect(codeWords({ id: '', code: '', kind: 'bogo', amount: 0, active: true, buyQty: 2, getQty: 1 })).toBe('Buy 2, get 1 free'); expect(csv([['=1+1', 'a"b']])).toBe('"\'=1+1","a""b"');
  });
});
