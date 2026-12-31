// Commercial (Box/org) + Tax Center panels: honest empty/not-configured
// states wired to the real billing macros via lensRun.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { CommercialBillingPanel } from '@/components/billing/CommercialBillingPanel';
import { TaxCenterPanel } from '@/components/billing/TaxCenterPanel';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });

beforeEach(() => lensRun.mockReset());

describe('CommercialBillingPanel', () => {
  it('empty state: no org yet, create form, no fake records', async () => {
    lensRun.mockImplementation(() => ok({ orgs: [], moneyLive: false }));
    render(<CommercialBillingPanel />);
    expect(await screen.findByText('No organization yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create organization' })).toBeTruthy();
    expect(lensRun).toHaveBeenCalledWith('billing', 'commercial-org-list', {});
  });

  it('populated org names money OFF and shows real quotes/invoices', async () => {
    lensRun.mockImplementation((_d: string, action: string) => {
      if (action === 'commercial-org-list') return ok({ orgs: [{ id: 'org_1', name: 'Acme', kind: 'business', billingMode: 'concord_direct', role: 'owner' }], moneyLive: false });
      return ok({ org: { id: 'org_1', name: 'Acme' }, moneyLive: false,
        quotes: [{ id: 'quo_1', status: 'accepted', totalCents: 50000, kind: 'box' }],
        invoices: [{ id: 'inv_1', status: 'open', totalCents: 25000, amountPaidCents: 0, milestone: 1 }],
        serviceAgreements: [] });
    });
    render(<CommercialBillingPanel />);
    expect(await screen.findByText(/Money is OFF/)).toBeTruthy();
    expect(screen.getByText('$500.00')).toBeTruthy();
    expect(screen.getByText(/No maintenance agreement/)).toBeTruthy();
  });
});

describe('TaxCenterPanel', () => {
  it('honest empty: no income, no documents, identity not on file', async () => {
    lensRun.mockImplementation((_d: string, action: string) => {
      if (action === 'tax-center-position') return ok({ taxYear: 2026,
        income: { totalCents: 0, entries: 0, basis: 'ledger basis' }, documents: [],
        unresolved: [], missing: [{ kind: 'no_tax_documents_generated', note: 'forms issue only on established obligation' }],
        deadlines: [{ item: 'Individual return (general)', monthDay: '04-15', taxYear: 2027, basis: 'general' }],
        disclaimer: 'Records infrastructure, not an accountant' });
      if (action === 'tax-center-accountant-grants') return ok({ grants: [] });
      return ok({ onFile: false });
    });
    render(<TaxCenterPanel />);
    expect(await screen.findByText(/No ledger income recorded/)).toBeTruthy();
    expect(screen.getByText(/No tax documents generated/)).toBeTruthy();
    expect(screen.getByText(/not on file/)).toBeTruthy();
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('billing', 'tax-center-position', expect.anything()));
  });

  it('an open item can be marked resolved, and the list is read again', async () => {
    let open = true;
    lensRun.mockImplementation((_d: string, action: string) => {
      if (action === 'tax-center-item-resolve') { open = false; return ok({ resolved: true }); }
      if (action === 'tax-center-position') return ok({ taxYear: 2026,
        income: { totalCents: 0, entries: 0, basis: 'ledger basis' }, documents: [], deadlines: [], missing: [],
        unresolved: open ? [{ id: 'item_1', kind: 'missing_cost_basis' }] : [], disclaimer: 'Records only' });
      if (action === 'tax-center-accountant-grants') return ok({ grants: [] });
      return ok({ onFile: false });
    });
    render(<TaxCenterPanel />);
    expect(await screen.findByText('Unresolved: missing cost basis')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }));
    await waitFor(() => expect(screen.queryByText('Unresolved: missing cost basis')).toBeNull());
    expect(lensRun).toHaveBeenCalledWith('billing', 'tax-center-item-resolve', { itemId: 'item_1', resolution: 'resolved_by_owner' });
  });
});
