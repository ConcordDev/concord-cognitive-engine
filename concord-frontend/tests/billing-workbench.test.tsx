// The Billing workbench, economy dashboard and payout panel against the real
// response shapes of /api/economy/*.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

const m = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), balance: vi.fn(), history: vi.fn(), 
  tax: vi.fn(), current: vi.fn(), connectStatus: vi.fn(), connectStripe: vi.fn(), run: vi.fn(), toast: vi.fn(),
  invoices: [] as { id: string }[],
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: m.get, post: m.post },
  lensRun: vi.fn(() => new Promise(() => {})),
  apiHelpers: {
    economy: { balance: m.balance, history: m.history, createTaxSummary: m.tax, connectStatus: m.connectStatus, connectStripe: m.connectStripe },
    economics: { current: m.current },
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => '/lenses/billing', useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: ReactElement }) => <div>{children}</div> }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: m.run }) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: m.invoices }) }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, alerts: [{ id: 1 }], insights: [], isLive: false, lastUpdated: null }) }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: ({ content }: { content: string }) => <pre data-testid="snapshot">{content}</pre> }));

import { BillingWorkbench, type BillingView } from '@/components/billing/BillingWorkbench';
import { KeyboardProvider } from '@/lib/keyboard';
import BillingPage from '@/app/lenses/billing/page';
import { EconomyDashboard } from '@/components/billing/EconomyDashboard';
import { useUIStore } from '@/store/ui';
import { StripeConnectPanel } from '@/components/wallet/StripeConnectPanel';

const show = (ui: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const workbench = (tab: BillingView) => show(<BillingWorkbench tab={tab} />);
const data = (d: unknown) => Promise.resolve({ data: d });
const now = new Date().toISOString();
const history = [
  { id: 't1', type: 'usage', amount: -4, balance_after: 96, source: 'image_tool', created_at: now },
  { id: 't2', type: 'credit', amount: 25, balance_after: 100, description: 'Sale, print', created_at: now },
];
const FEES = { TOKEN_PURCHASE: 0, WITHDRAWAL: 0.01, MARKETPLACE_PURCHASE: 0.06, ROYALTY_PAYOUT: 0.02, musicDistribution: 0.06 };

beforeEach(() => {
  Object.values(m).forEach((f) => { if (typeof f === 'function') f.mockReset(); });
  m.invoices = [];
  useUIStore.setState({ addToast: m.toast });
  m.get.mockImplementation(() => data({ ok: true, purchasesOpen: false, policy: { deposit: { processorRate: 0.029, processorFixedCents: 30, serviceFeeCents: 10 } } }));
  m.balance.mockImplementation(() => data({ ok: true, balance: 100 }));
  m.history.mockImplementation(() => data({ transactions: history }));
});

describe('BillingWorkbench', () => {
  it('overview adds up usage and breaks transactions down by type', async () => {
    workbench('overview');
    expect(await screen.findByText('100 CT')).toBeInTheDocument();
    expect(await screen.findByText('usage: 1')).toBeInTheDocument();
    expect(screen.getByText('credit: 1')).toBeInTheDocument();
    expect(screen.getByText('image tool')).toBeInTheDocument();
    expect(screen.getByText('4 CT')).toBeInTheDocument();
  });

  it('plans show the royalty fee, and no buy path while purchases are closed', async () => {
    workbench('subscriptions');
    expect(await screen.findByText(/Purchases aren't open yet/)).toBeInTheDocument();
    expect(m.get).toHaveBeenCalledWith('/api/economic/config');
    expect(screen.getByText(/A 2% coin fee applies when a royalty is paid out/)).toBeInTheDocument();
    expect(screen.getByText(/4% marketplace fee on sales — creators keep 96%/)).toBeInTheDocument();
  });

  it('buys exactly the amount shown, with the card fee in the total', async () => {
    m.get.mockImplementation(() => data({ ok: true, purchasesOpen: true, policy: { deposit: { processorRate: 0.029, processorFixedCents: 30, serviceFeeCents: 10 } } }));
    m.post.mockImplementation(() => data({ ok: false, error: 'daily_purchase_cap' }));
    workbench('subscriptions');
    fireEvent.click((await screen.findByText('$10')).closest('button')!);
    fireEvent.click(screen.getByText('Buy 10 CC for $10.72'));
    expect(await screen.findByText('daily purchase cap')).toBeInTheDocument();
    expect(m.post).toHaveBeenCalledWith('/api/economy/buy/checkout', { tokens: 10 });
  });

  it('transactions filter on the server, make a tax summary, and export', async () => {
    m.tax.mockImplementation(() => data({ dtuId: 'dtu-9' }));
    const url = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: url, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    workbench('transactions');
    expect(await screen.findByText('+25 CT')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tax Summary DTU/ }));
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ type: 'success', message: 'Tax Summary DTU created: dtu-9' }));
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(click).toHaveBeenCalledOnce();
    const csv = await (url.mock.calls[0] as unknown as [Blob])[0].text();
    expect(csv).toContain('credit,25,100,Sale; print');
    click.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'credit' }));
    await waitFor(() => expect(m.history).toHaveBeenLastCalledWith({ limit: 100, type: 'credit' }));
  });

  it('invoice actions show the result, and a refusal shows its reason', async () => {
    m.invoices = [{ id: 'inv-1' }];
    m.run.mockResolvedValueOnce({ ok: true, result: { currency: 'USD', subtotal: 100, discounts: { totalDiscount: 10 }, tax: { ratePct: 5, taxAmount: 4.5 }, total: 94.5, lineItems: [{ description: 'Design', quantity: 2, unitPrice: 50, lineTotal: 100 }] } });
    workbench('billing');
    fireEvent.click(await screen.findByRole('button', { name: 'Invoice Calculation' }));
    expect(await screen.findByText('Design')).toBeInTheDocument();
    expect(m.run).toHaveBeenCalledWith({ id: 'inv-1', action: 'invoiceCalculation' });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss result' }));
    expect(screen.queryByText('Design')).toBeNull();
    m.run.mockResolvedValueOnce({ ok: false, error: 'no line items' });
    fireEvent.click(screen.getByRole('button', { name: 'Churn Prediction' }));
    expect(await screen.findByText('Action failed: no line items')).toBeInTheDocument();
  });
});

describe('Billing page', () => {
  it('a buyer back from Stripe lands on the confirmation, not the overview', async () => {
    window.history.replaceState(null, '', '/lenses/billing?success=true&tokens=20');
    show(<KeyboardProvider><BillingPage /></KeyboardProvider>);
    expect(await screen.findByText('Payment sent')).toBeInTheDocument();
    expect(screen.getByText(/Your 20 CC purchase/)).toBeInTheDocument();
    window.history.replaceState(null, '', '/');
  });

  it('opens on the overview otherwise', async () => {
    show(<KeyboardProvider><BillingPage /></KeyboardProvider>);
    expect(await screen.findByText('Top Token Consumers')).toBeInTheDocument();
  });
});

describe('EconomyDashboard', () => {
  const served: Record<string, unknown> = {
    '/api/economy/balance': { balance: 1200 },
    '/api/economy/status': { status: 'ok', circulatingSupply: 5000 },
    '/api/economy/fees': { fees: FEES, policyVersion: 'v-test', policy: { cashOut: { feeCap: 25, minimum: 5 } } },
  };

  it('shows the served rates, and says "not tracked" instead of inventing figures', async () => {
    m.get.mockImplementation((u: string) => data(served[u]));
    m.current.mockImplementation(() => data({ gmv: 0 }));
    show(<EconomyDashboard />);
    expect(await screen.findByText('2.00%')).toBeInTheDocument();
    expect(screen.getByText('1,200 CC')).toBeInTheDocument();
    expect(screen.getByText(/Current policy \(v-test\)/)).toBeInTheDocument();
    expect(screen.getAllByText('not tracked').length).toBe(2);
    expect(screen.getByTestId('snapshot').textContent).toContain('capped $25, $5 minimum');
  });

  it('says so when the backend is down', async () => {
    m.get.mockRejectedValue(new Error('down'));
    m.current.mockRejectedValue(new Error('down'));
    show(<EconomyDashboard />);
    expect(await screen.findByText('Economy backend unreachable.')).toBeInTheDocument();
    expect(await screen.findByText(/Fee schedule unavailable/)).toBeInTheDocument();
  });
});

describe('StripeConnectPanel', () => {
  const status = (connected: boolean, onboardingComplete = false) => m.connectStatus.mockImplementation(() => data({ ok: true, connected, onboardingComplete }));
  beforeEach(() => m.get.mockImplementation(() => data({ ok: true, balance: 5000 })));

  it('an unconnected account opens onboarding, or shows why it cannot', async () => {
    status(false);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    m.connectStripe.mockImplementationOnce(() => data({ ok: true, onboardingUrl: 'https://connect.example/x' }));
    show(<StripeConnectPanel />);
    const button = await screen.findByRole('button', { name: /Connect Bank Account/ });
    fireEvent.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://connect.example/x', '_blank'));
    m.connectStripe.mockImplementationOnce(() => data({ ok: false, error: 'stripe_not_configured' }));
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText('stripe not configured')).toBeInTheDocument();
    open.mockRestore();
  });

  it('a half-finished account is asked to complete verification', async () => {
    status(true);
    show(<StripeConnectPanel />);
    expect(await screen.findByRole('button', { name: /Complete Verification/ })).toBeInTheDocument();
  });

  it('cash-out enforces the minimum and balance, and caps the fee', async () => {
    status(true, true);
    m.post.mockImplementationOnce(() => Promise.reject({ response: { data: { error: 'money_off' } } }));
    show(<StripeConnectPanel />);
    expect(await screen.findByText('5,000 CC')).toBeInTheDocument();
    const input = screen.getByPlaceholderText('Min 15 CC');
    fireEvent.change(input, { target: { value: '14' } });
    expect(screen.getByText('Minimum withdrawal is 15 CC')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '5001' } });
    expect(screen.getByText(/Insufficient balance/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '100' } });
    expect(screen.getByText('-2.00 CC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'MAX' }));
    expect(screen.getByText('-25.00 CC')).toBeInTheDocument();
    expect(screen.getByText('$4975.00')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: /Withdraw 5,000 CC/ });
    fireEvent.click(submit);
    expect(await screen.findByText('money off')).toBeInTheDocument();
    m.post.mockImplementationOnce(() => data({ ok: true }));
    fireEvent.click(submit);
    expect(await screen.findByText(/Withdrawal of 5000 CC submitted/)).toBeInTheDocument();
    expect(m.post).toHaveBeenLastCalledWith('/api/economy/withdraw', { amount: 5000 });
  });
});
