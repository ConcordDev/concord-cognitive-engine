/** Getting around Retail: every section and view opens the right thing, and it remembers where you were. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ commands: [] as { id: string; keys: string; action: () => void }[] }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: (c: typeof h.commands) => { h.commands = c; } }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: { articles: [{ title: 'Shops busy' }] }, isLive: true, lastUpdated: null }) }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: ({ articles }: { articles: { title: string }[] }) => <p>{articles[0].title}</p> }));
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock('@/components/retail/app/Register', () => ({ Register: ({ onNavigate }: { onNavigate: (s: string, sub?: string) => void }) => <button onClick={() => onNavigate('products', 'lowstock')}>panel Register</button> }));
vi.mock('@/components/retail/app/OrdersView', () => ({ OrdersView: ({ onOpenReturns }: { onOpenReturns: () => void }) => <button onClick={onOpenReturns}>panel OrdersView</button> }));
vi.mock('@/components/retail/app/LowStockView', () => ({ LowStockView: ({ onEditCatalog }: { onEditCatalog: () => void }) => <button onClick={onEditCatalog}>panel LowStockView</button> }));
vi.mock('@/components/retail/CustomersPanel', () => ({ default: () => <p>panel CustomersPanel</p> }));
vi.mock('@/components/retail/ReturnsPanel', () => ({ default: () => <p>panel ReturnsPanel</p> }));
vi.mock('@/components/retail/RefundsPanel', () => ({ default: () => <p>panel RefundsPanel</p> }));
vi.mock('@/components/retail/AbandonedCartsPanel', () => ({ default: () => <p>panel AbandonedCartsPanel</p> }));
vi.mock('@/components/retail/CollectionsPanel', () => ({ default: () => <p>panel CollectionsPanel</p> }));
vi.mock('@/components/retail/InventoryTransfers', () => ({ default: () => <p>panel InventoryTransfers</p> }));
vi.mock('@/components/retail/FulfillmentBoard', () => ({ default: () => <p>panel FulfillmentBoard</p> }));
vi.mock('@/components/retail/ShippingLabelsPanel', () => ({ default: () => <p>panel ShippingLabelsPanel</p> }));
vi.mock('@/components/retail/ShippingZonesEditor', () => ({ default: () => <p>panel ShippingZonesEditor</p> }));
vi.mock('@/components/retail/DiscountsManager', () => ({ default: () => <p>panel DiscountsManager</p> }));
vi.mock('@/components/retail/CampaignsManager', () => ({ default: () => <p>panel CampaignsManager</p> }));
vi.mock('@/components/retail/GiftCardsPanel', () => ({ default: () => <p>panel GiftCardsPanel</p> }));
vi.mock('@/components/retail/DisplaysPanel', () => ({ default: () => <p>panel DisplaysPanel</p> }));
vi.mock('@/components/retail/SalesAnalytics', () => ({ default: () => <p>panel SalesAnalytics</p> }));
vi.mock('@/components/retail/TicketQueuePanel', () => ({ default: () => <p>panel TicketQueuePanel</p> }));
vi.mock('@/components/retail/ReviewsPanel', () => ({ default: () => <p>panel ReviewsPanel</p> }));
vi.mock('@/components/retail/PipelinePanel', () => ({ default: () => <p>panel PipelinePanel</p> }));
vi.mock('@/components/retail/StorefrontManager', () => ({ default: () => <p>panel StorefrontManager</p> }));
vi.mock('@/components/retail/ChannelsPanel', () => ({ default: () => <p>panel ChannelsPanel</p> }));
vi.mock('@/components/retail/StaffPanel', () => ({ default: () => <p>panel StaffPanel</p> }));
vi.mock('@/components/retail/ProductCatalogPanel', () => ({ ProductCatalogPanel: () => <p>panel ProductCatalogPanel</p> }));
vi.mock('@/components/retail/RetailActionPanel', () => ({ RetailActionPanel: () => <p>panel RetailActionPanel</p> }));
vi.mock('@/components/retail/TaxRatesPanel', () => ({ TaxRatesPanel: () => <p>panel TaxRatesPanel</p> }));
vi.mock('@/components/retail/FeedItemsPanel', () => ({ FeedItemsPanel: () => <p>panel FeedItemsPanel</p> }));

import { RetailApp } from '@/components/retail/app/RetailApp';
import { SECTIONS } from '@/components/retail/app/sections';

/** What each section and view should open. */
const MAP: Record<string, Record<string, string>> = {
  Register: { '': 'Register' },
  Orders: { 'All orders': 'OrdersView', Returns: 'ReturnsPanel', Refunds: 'RefundsPanel', 'Abandoned carts': 'AbandonedCartsPanel' },
  Products: { Catalog: 'ProductCatalogPanel', 'Low stock': 'LowStockView', Collections: 'CollectionsPanel', Transfers: 'InventoryTransfers' },
  Customers: { '': 'CustomersPanel' },
  Fulfillment: { Queue: 'FulfillmentBoard', Labels: 'ShippingLabelsPanel', 'Shipping zones': 'ShippingZonesEditor' },
  Marketing: { Discounts: 'DiscountsManager', Campaigns: 'CampaignsManager', 'Gift cards': 'GiftCardsPanel', Displays: 'DisplaysPanel' },
  Analytics: { Sales: 'SalesAnalytics', 'Inventory & pipeline math': 'RetailActionPanel', 'Market wire': 'FeedItemsPanel' },
  Service: { Tickets: 'TicketQueuePanel', Reviews: 'ReviewsPanel', 'B2B pipeline': 'PipelinePanel' },
  Store: { 'Online store': 'StorefrontManager', Channels: 'ChannelsPanel', Taxes: 'TaxRatesPanel', Staff: 'StaffPanel' },
};
const rail = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });
const panel = (name: string) => screen.getByText(`panel ${name}`);

beforeEach(() => window.localStorage.clear());

describe('RetailApp', () => {
  it('has a test for every section and view there is', () => {
    expect(Object.fromEntries(SECTIONS.map((s) => [s.label, s.subs?.map((x) => x.label) ?? ['']]))).toEqual(Object.fromEntries(Object.entries(MAP).map(([k, v]) => [k, Object.keys(v)])));
  });

  it.each(Object.entries(MAP))('%s opens its first view, then each of the others', (section, views) => {
    render(<RetailApp />);
    fireEvent.click(rail(section));
    expect(rail(section).getAttribute('aria-current')).toBe('page');
    panel(Object.values(views)[0]);
    for (const [tab, name] of Object.entries(views)) {
      if (!tab) continue;
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.getByRole('tab', { name: tab }).getAttribute('aria-selected')).toBe('true');
      panel(name);
      expect(screen.getAllByText(/^panel /)).toHaveLength(1);
    }
  });

  it('opens on the register, and follows links between views', () => {
    render(<RetailApp />);
    fireEvent.click(panel('Register'));
    fireEvent.click(panel('LowStockView'));
    panel('ProductCatalogPanel');
    fireEvent.click(rail('Orders'));
    fireEvent.click(panel('OrdersView'));
    panel('ReturnsPanel');
    expect(screen.getByRole('heading', { name: 'Returns bench' })).toBeTruthy();
  });

  it('comes back to where you left off, and ignores a place that no longer exists', () => {
    const first = render(<RetailApp />);
    fireEvent.click(rail('Store'));
    fireEvent.click(screen.getByRole('tab', { name: 'Taxes' }));
    first.unmount();
    const second = render(<RetailApp />);
    panel('TaxRatesPanel');
    second.unmount();
    for (const junk of ['{"section":"attic"}', 'not json']) {
      window.localStorage.setItem('retail:nav', junk);
      const v = render(<RetailApp />);
      panel('Register');
      v.unmount();
    }
  });

  it('jumps with the number keys', () => {
    render(<RetailApp />);
    expect(h.commands.map((c) => c.keys)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    act(() => h.commands[6].action());
    panel('SalesAnalytics');
  });

  it('puts the news and the product feed on the market wire', () => {
    render(<RetailApp />);
    fireEvent.click(rail('Analytics'));
    fireEvent.click(screen.getByRole('tab', { name: 'Market wire' }));
    expect(screen.getByText('Shops busy')).toBeTruthy();
    expect(screen.getByText('Get products')).toBeTruthy();
  });
});
