/**
 * Real Estate — Estate Agent Window (Tier 2, money off): honesty pins.
 *  - transactions-not-open chip; rooms once; no price/buy/pay/send-offer
 *  - counts reconcile, showing X of Y; source tags; stale chip
 *  - viewing requested is not booked; confirm books via Calendar macro
 *  - offers recorded only, documents missing names its listing
 *  - manifest REAL_WORKSPACE, no valuation/trading actions surfaced
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import AgentWindow from '@/components/realestate/AgentWindow';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const place = {
  id: 'p1', title: 'TEST Maple', address: '1 TEST Way', area: 'North', city: '', region: '', postalCode: '',
  beds: 3, baths: 2, sqft: null, lotSqft: null, yearBuilt: null, kind: 'House', description: '',
  lat: null, lng: null, status: '', viewingOpen: true, sourceType: 'recorded', sourceLabel: 'Recorded by you',
  sourceName: '', sourceDate: null, sourceRef: '', createdAt: '2026-12-20T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z', lastCheckedAt: null, stale: false, staleBasis: '2026-12-20',
  photoUrl: '', photos: [], floorPlanUrl: '', openHouse: null, documentCount: 0, documentsMissing: true,
};
const stalePlace = {
  ...place, id: 'p2', title: 'TEST Elm', address: '2 TEST Way', area: 'East', viewingOpen: false,
  sourceType: 'imported', sourceLabel: 'Imported listing', sourceName: 'TEST feed', sourceDate: '2026-10-01',
  stale: true, staleBasis: '2026-10-01', documentCount: 1, documentsMissing: false,
};

function setBackend(overrides: Record<string, unknown> = {}) {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    if (action in overrides) return ok(overrides[action]);
    switch (action) {
      case 'window-list': return ok({
        places: [place, stalePlace], total: 2,
        byArea: [{ area: 'North', count: 1 }, { area: 'East', count: 1 }],
        staleAfterDays: 30, viewings: [], offers: [], documents: [],
        documentsMissing: [{ listingId: 'p1', listingTitle: 'TEST Maple' }],
        favouriteIds: [], countsBasis: 'recorded',
      });
      case 'notes-list': return ok({ notes: [] });
      default: return ok({});
    }
  });
}

describe('Estate Agent Window', () => {
  beforeEach(() => setBackend());

  it('money-off chip, rooms once, counts reconcile, no price or transaction buttons', async () => {
    render(<AgentWindow />);
    expect(await screen.findByText(/Transactions not open yet — nothing is bought or paid here/)).toBeTruthy();
    for (const room of ['Places', 'Listings', 'Viewings', 'Offers', 'Documents']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
    expect(await screen.findByText(/2 listings recorded/)).toBeTruthy();
    expect(screen.getByText(/North 1 · East 1/)).toBeTruthy();
    expect(screen.getByText(/Showing 2 of 2/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /buy|pay now|send offer|checkout|make an offer/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$\s?\d/);
    expect(screen.getByText(/Wallet payments not open yet/)).toBeTruthy();
  });

  it('status chips and source tags come from recorded state; missing documents name the listing', async () => {
    render(<AgentWindow />);
    expect((await screen.findAllByText('Viewing open')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Documents missing').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Listing stale — check source').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Imported listing/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No document recorded for TEST Maple/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No photo recorded for this place/).length).toBeGreaterThan(0);
    expect(screen.getByText(/What we know/)).toBeTruthy();
    expect(screen.getByText(/What is missing/)).toBeTruthy();
  });

  it('book a viewing requests first — booked only after Calendar confirm', async () => {
    const calls: string[] = [];
    setBackend({
      'viewing-request': { viewing: { id: 'v1', listingId: 'p1', status: 'requested', calendarEventId: null } },
    });
    const orig = lensRunMock.getMockImplementation()!;
    lensRunMock.mockImplementation((d: string, a: string, i: unknown) => { calls.push(a); return orig(d, a, i); });
    render(<AgentWindow />);
    fireEvent.click(await screen.findByRole('button', { name: /Book a viewing/ }));
    expect(await screen.findByText(/Viewing requested for TEST Maple/)).toBeTruthy();
    expect(screen.getByText(/nothing is booked until you confirm in Calendar/)).toBeTruthy();
    expect(calls).toContain('viewing-request');
    expect(calls).not.toContain('viewing-confirm');
  });

  it('existing requested viewing shows confirm, not a second booking form', async () => {
    const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    setBackend({
      'window-list': {
        places: [place], total: 1, byArea: [{ area: 'North', count: 1 }], staleAfterDays: 30,
        viewings: [{ id: 'v1', listingId: 'p1', listingTitle: 'TEST Maple', date: soon, time: '11:00', kind: 'in_person', status: 'requested', calendarEventId: null }],
        offers: [], documents: [], documentsMissing: [{ listingId: 'p1', listingTitle: 'TEST Maple' }],
        favouriteIds: [], countsBasis: 'recorded',
      },
    });
    render(<AgentWindow />);
    expect(await screen.findByRole('button', { name: /Confirm in Calendar/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Book a viewing$/ })).toBeNull();
    expect(screen.getAllByText(/Requested/).length).toBeGreaterThan(0);
  });

  it('offers room: recorded only, no amount field, nothing sent', async () => {
    render(<AgentWindow />);
    await screen.findByText(/Showing 2 of 2/);
    fireEvent.click(screen.getByRole('button', { name: /^Offers$/ }));
    expect(await screen.findByText(/Offers are recorded here only\. Nothing is sent or paid, and no amount is stored/)).toBeTruthy();
    expect(screen.queryByLabelText(/amount|price/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Record offer draft/ })).toBeTruthy();
  });

  it('manifest is REAL_WORKSPACE with no valuation or trading actions', () => {
    const m = (LENS_MANIFESTS as any[]).find((x) => x.domain === 'realestate');
    expect(m).toBeTruthy();
    expect(m.dataTier).toBe('REAL_WORKSPACE');
    expect(m.actions.join(' ')).not.toMatch(/capRate|comparable|mortgage|appraisal|trade/i);
    expect(m.emptyState.caption).toMatch(/transactions are not open/);
  });
});
