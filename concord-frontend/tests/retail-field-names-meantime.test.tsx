/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-retail-012 (meantime remainder) — FIXER-AUTHORED,
// flagged per BUILDER-RULES-V1 §6 (tests/fixtures are read-only to the
// fixer; this file is offered as the ticket's gate evidence).
//
// The lens-complete re-scan of Retail (live build 942c33ccaf, all nine
// views) found the sweep-era claim's residue: the Discounts form's kind
// select carried id/name but NO accessible name, and the three view
// search inputs (Register, Orders, Customers) carried no id/name at
// all. Each now carries the missing attributes in its file's own
// convention. On the pristine components these queries find nothing.
//
// Run: ./node_modules/.bin/vitest run tests/retail-field-names-meantime.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const emptyResult = {
  discounts: [], customers: [], orders: [], products: [], campaigns: [], returns: [], refunds: [],
  parked: [], buckets: [], items: [], rows: [], storefront: null, catalog: [], totals: null, day: null, lowStock: [], hours: [], carts: [], lines: [],
};
const empty = { data: { ok: true, result: emptyResult, error: null } };
const lensRun = vi.fn(async () => empty);
const runDomain = vi.fn(async (_d: string, action: string) =>
  action === 'analytics-hourly'
    ? { data: { ok: true, result: { today: [], yesterday: [], goal: 0 }, error: null } }
    : empty);
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRun(...a),
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
  api: { delete: vi.fn(), patch: vi.fn() },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { DiscountsManager } from '@/components/retail/DiscountsManager';
import { CustomersPanel } from '@/components/retail/CustomersPanel';
import { OrdersView } from '@/components/retail/app/OrdersView';
import { Register } from '@/components/retail/app/Register';

describe('FIX-retail-012 remainder — the last unnamed retail fields are named', () => {
  it('Marketing: the discount kind select has an accessible name', async () => {
    render(<DiscountsManager />);
    const kind = await screen.findByLabelText('Discount kind');
    expect(kind.tagName).toBe('SELECT');
    expect(kind.id).toBe('retail-kind');
  });

  it('Customers: the search input carries id and name', async () => {
    render(<CustomersPanel />);
    const search = await screen.findByLabelText('Search customers');
    expect(search.id).toBe('retail-customer-search');
    expect(search.getAttribute('name')).toBe('customer-search');
  });

  it('Orders: the search input is named and carries id/name', async () => {
    render(<OrdersView onOpenReturns={() => {}} />);
    const search = await screen.findByLabelText('Search orders');
    expect(search.id).toBe('retail-order-search');
    expect(search.getAttribute('name')).toBe('order-search');
  });

  it('Register: the search input is named and carries id/name', async () => {
    render(<Register onNavigate={() => {}} />);
    const search = await screen.findByLabelText('Search products');
    expect(search.id).toBe('retail-register-search');
    expect(search.getAttribute('name')).toBe('register-search');
  });
});
