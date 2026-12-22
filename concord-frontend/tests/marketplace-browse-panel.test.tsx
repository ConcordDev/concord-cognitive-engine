/** Browsing the shop: filters, the featured shelf, live activity, and what an empty or broken shop says. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ m: {} as Record<string, unknown>, dtus: [] as unknown[], publish: vi.fn(), refetch: vi.fn(), live: null as unknown }));
vi.mock('@/components/marketplace/MarketplaceProvider', () => ({ useMarketplace: () => h.m }));
vi.mock('@/hooks/useLensDTUs', () => ({ useLensDTUs: () => ({ contextDTUs: h.dtus, hyperDTUs: [], megaDTUs: [], regularDTUs: [], tierDistribution: {}, publishToMarketplace: h.publish, refetch: h.refetch }) }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: h.live, insights: [], isLive: true, lastUpdated: null }) }));
vi.mock('@/components/marketplace/ItemCard', () => ({ ItemCard: ({ item, onAddToCart, onSelect, onRoyaltyClick }: { item: { id: string; title: string }; onAddToCart: (i: unknown) => void; onSelect: (i: { id: string }) => void; onRoyaltyClick: (id: string) => void }) => <div><button onClick={() => onSelect(item)}>open {item.title}</button><button onClick={() => onAddToCart(item)}>buy {item.title}</button><button onClick={() => onRoyaltyClick(item.id)}>royalty {item.title}</button></div>, WaveformBars: () => <i>wave</i>, starRating: () => null }));
vi.mock('@/components/marketplace/EmptyShop', () => ({ EmptyShop: ({ onList }: { onList: () => void }) => <button onClick={onList}>first listing</button> }));
vi.mock('@/components/lens/MarketplaceTab', () => ({ MarketplaceTab: () => null }));
vi.mock('@/components/artifact/ArtifactRenderer', () => ({ ArtifactRenderer: () => <i>art</i> }));
vi.mock('@/components/artifact/ArtifactUploader', () => ({ ArtifactUploader: ({ onUploadComplete }: { onUploadComplete: () => void }) => <button onClick={onUploadComplete}>uploaded</button> }));
vi.mock('@/components/feedback/FeedbackWidget', () => ({ FeedbackWidget: () => null }));
vi.mock('@/components/lens/LensContextPanel', () => ({ LensContextPanel: ({ onPublish }: { onPublish: (d: { id: string }) => void }) => <button onClick={() => onPublish({ id: 'd9' })}>publish</button> }));
vi.mock('@/components/dtu/ProvenanceBadge', () => ({ ProvenanceBadge: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => <i>live panel</i> }));
vi.mock('@/components/marketplace/TrendingListings', () => ({ TrendingListings: () => <i>trending</i> }));
vi.mock('@/components/world-lens/SocialProofFeed', () => ({ default: () => <i>proof</i> }));
vi.mock('@/components/social/TrendingDomains', () => ({ TrendingDomains: () => <i>domains</i> }));

import { BrowsePanel } from '@/components/marketplace/BrowsePanel';
import { emitEvent } from '@/lib/realtime/event-bus';

const item = (id: string, extra = {}) => ({ id, title: `Item ${id}`, description: '', type: 'template', creator: { name: 'Ada' }, prices: { basic: 5, premium: 0, unlimited: 0, exclusive: 0 }, rating: 4, ratingCount: 1, sales: 7, tags: [], createdAt: '', ...extra });
const shop = (over: Record<string, unknown> = {}) => {
  const items = [item('a'), item('b')];
  h.m = { allItems: items, filteredItems: items, featuredItems: [], featuredIdx: 0, setFeaturedIdx: vi.fn(), search: '', setSearch: vi.fn(), category: 'all', setCategory: vi.fn(), genreFilter: 'All Categories', setGenreFilter: vi.fn(), sortBy: 'popular', setSortBy: vi.fn(), viewMode: 'grid', setViewMode: vi.fn(), isBrowseLoading: false, browseHasError: false, browseErrorMessage: '', refetchBrowse: vi.fn(), deferredReady: true, setTab: vi.fn(), setShowNewListing: vi.fn(), addToCart: vi.fn(), handlePlay: vi.fn(), previewItem: null, isPlaying: false, setSelectedArtifactId: vi.fn(), setRoyaltyVizDtuId: vi.fn(), watchlist: new Set(), toggleWatchlist: vi.fn(), ...over };
  render(<BrowsePanel />);
  return h.m as Record<string, ReturnType<typeof vi.fn>>;
};

beforeEach(() => { vi.clearAllMocks(); h.dtus = []; h.live = null; });

describe('BrowsePanel', () => {
  it('lists what matches and passes on every filter', () => {
    const m = shop();
    expect(screen.getByText('2 items found')).toBeTruthy();
    fireEvent.click(screen.getByText('Artwork'));
    expect(m.setCategory).toHaveBeenCalledWith('artwork');
    fireEvent.change(screen.getByPlaceholderText(/Search templates/), { target: { value: 'lamp' } });
    expect(m.setSearch).toHaveBeenCalledWith('lamp');
    fireEvent.change(screen.getByDisplayValue('All Categories'), { target: { value: 'Design' } });
    expect(m.setGenreFilter).toHaveBeenCalledWith('Design');
    fireEvent.change(screen.getByDisplayValue('Popular'), { target: { value: 'newest' } });
    expect(m.setSortBy).toHaveBeenCalledWith('newest');
    fireEvent.click(screen.getByLabelText('List view'));
    fireEvent.click(screen.getByLabelText('Grid view'));
    expect(m.setViewMode.mock.calls).toEqual([['list'], ['grid']]);
    fireEvent.click(screen.getByText('open Item a'));
    expect(m.setSelectedArtifactId).toHaveBeenCalledWith('a');
    fireEvent.click(screen.getByText('buy Item b'));
    expect(m.addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
    fireEvent.click(screen.getByText('royalty Item b'));
    expect(m.setRoyaltyVizDtuId).toHaveBeenCalledWith('b');
  });

  it('steps round the featured shelf in both directions', () => {
    const m = shop({ featuredItems: [item('x', { title: 'Lamp set' }), item('y')], featuredIdx: 0 });
    expect(screen.getByRole('heading', { name: 'Lamp set' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Previous'));
    fireEvent.click(screen.getByLabelText('Next'));
    const [back, next] = m.setFeaturedIdx.mock.calls.map(([f]) => f as (i: number) => number);
    expect([back(0), next(1), next(0)]).toEqual([1, 0, 1]);
    fireEvent.click(screen.getByText('Add to Cart'));
    expect(m.addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'x' }));
  });

  it('shows only the invitation to list when the whole shop is empty', () => {
    const m = shop({ allItems: [], filteredItems: [] });
    expect(screen.queryByPlaceholderText(/Search templates/)).toBeNull();
    expect(screen.queryByText('Recent Activity')).toBeNull();
    expect(screen.queryByText('trending')).toBeNull();
    fireEvent.click(screen.getByText('first listing'));
    expect(m.setTab).toHaveBeenCalledWith('sell');
    expect(m.setShowNewListing).toHaveBeenCalledWith(true);
  });

  it('does not call the shop empty while loading, broken, or just filtered', () => {
    shop({ allItems: [], filteredItems: [], isBrowseLoading: true });
    expect(screen.getByText('Loading listings...')).toBeTruthy();
    expect(screen.queryByText('first listing')).toBeNull();
    cleanup();
    const broken = shop({ allItems: [], filteredItems: [], browseHasError: true, browseErrorMessage: 'Shop is down' });
    expect(screen.getByText('Shop is down')).toBeTruthy();
    expect(screen.queryByText('first listing')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(broken.refetchBrowse).toHaveBeenCalled();
    cleanup();
    const filtered = shop({ filteredItems: [], search: 'zzz' });
    fireEvent.click(screen.getByText('Clear search'));
    expect(filtered.setSearch).toHaveBeenCalledWith('');
  });

  it('shows sales and listings as they happen, even in an empty shop', () => {
    shop({ allItems: [], filteredItems: [] });
    act(() => { emitEvent('marketplace:purchase', { dtuId: 'd1', title: 'Lamp', price: 5 }); emitEvent('market:listing', { dtuId: 'd2' }); });
    expect(screen.getByText('Recent Activity')).toBeTruthy();
    expect(screen.getByText('Lamp').previousSibling!.textContent).toBe('sold');
    expect(screen.getByText('d2').previousSibling!.textContent).toBe('listed');
  });

  it('publishes a saved item and reloads after an upload', () => {
    h.dtus = [{ id: 'd1', title: 'Poster', artifact: {} }, { id: 'd2', title: 'No file' }];
    h.live = { x: 1 };
    shop();
    expect(screen.getByText('Poster')).toBeTruthy();
    expect(screen.queryByText('No file')).toBeNull();
    expect(screen.getByText('live panel')).toBeTruthy();
    fireEvent.click(screen.getByText('publish'));
    expect(h.publish).toHaveBeenCalledWith({ dtuId: 'd9' });
    fireEvent.click(screen.getByText('uploaded'));
    expect(h.refetch).toHaveBeenCalled();
  });
});
