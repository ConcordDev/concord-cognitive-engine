import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ lensRun: vi.fn(), lookup: vi.fn(), subs: new Map<string, (d: unknown) => void>(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  lensRun: h.lensRun,
}));
vi.mock('@/lib/realtime/socket', () => ({
  connectSocket: vi.fn(),
  subscribe: (name: string, fn: (d: unknown) => void) => { h.subs.set(name, fn); return () => h.subs.delete(name); },
}));
vi.mock('@/lib/public-lookup', async (orig) => ({ ...(await orig<object>()), publicLookup: h.lookup, carryLookupMeta: vi.fn() }));
vi.mock('@/components/common/LookupNotice', () => ({ LookupNotice: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));

import { ComplianceScreener } from '@/components/law/ComplianceScreener';
import { FrameworkCoverage } from '@/components/law/FrameworkCoverage';
import { LawContracts } from '@/components/law/LawContracts';
import { LawFeed } from '@/components/law/LawFeed';
import { InvoicesPanel } from '@/components/legal/InvoicesPanel';
import { MatterCourtList } from '@/components/legal/MatterCourtList';
import { PaymentsPanel } from '@/components/legal/PaymentsPanel';
import { ReportsPanel } from '@/components/legal/ReportsPanel';
import { TrustAccountsPanel } from '@/components/legal/TrustAccountsPanel';
import { OpenMatterChip } from '@/components/legal/chambers/OpenMatterChip';
import { setOpenMatter } from '@/components/legal/chambers/matterContext';
import { KeyboardProvider } from '@/lib/keyboard';
import { DocketRoom } from '@/components/legal/chambers/rooms/DocketRoom';
import { IntakeConflictsRoom } from '@/components/legal/chambers/rooms/IntakeConflictsRoom';
import { MattersRoom } from '@/components/legal/chambers/rooms/MattersRoom';
import { TimeTrustRoom } from '@/components/legal/chambers/rooms/TimeTrustRoom';

const MATTER = { id: 'm1', name: 'Harbour v. Ridgeline', number: 'M-1', status: 'open', clientName: 'Harbour LLC', court: 'SDNY', caseNumber: '24-101', matterType: 'litigation', billingType: 'hourly' };
const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
const refuse = (error: string) => ({ data: { ok: false, error, result: null } });
let replies: Record<string, unknown>;

const norm = (c: unknown[]) => (typeof c[0] === 'string' ? { action: c[1] as string, input: c[2] } : (c[0] as { action: string; input: unknown }));
const inputs = (action: string) => h.lensRun.mock.calls.map(norm).filter((c) => c.action === action).map((c) => c.input);
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const mount = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><KeyboardProvider>{ui}</KeyboardProvider></QueryClientProvider>);

beforeEach(() => {
  h.lensRun.mockReset(); h.lookup.mockReset(); h.toast.mockReset(); h.subs.clear();
  setOpenMatter('');
  replies = { 'matters-list': ok({ matters: [MATTER] }), 'contract-dashboard': ok(null), 'contract-trends': ok(null), 'payment-portal-summary': ok({ openInvoices: [], totalDue: 0, totalPaid: 0 }) };
  h.lensRun.mockImplementation(async (...a: unknown[]) => replies[norm(a).action] ?? ok(null));
});

describe('PaymentsPanel', () => {
  const portal = { openInvoices: [{ id: 'i1', number: 'INV-1', matterName: 'Harbour', clientName: 'Harbour LLC', issuedAt: '2026-11-01', dueAt: '2026-12-01', total: 200, paid: 50, balance: 150, overdue: true }], totalDue: 150, totalPaid: 50 };

  it('needs an amount and a target, then records against the invoice', async () => {
    replies['invoices-list'] = ok({ invoices: [{ id: 'i1', number: 'INV-1', matterId: 'm1', matterName: 'Harbour', clientName: '', total: 200, status: 'open' }] });
    replies['payment-portal-summary'] = ok(portal);
    mount(<PaymentsPanel />);
    await screen.findByRole('option', { name: /INV-1/ });
    click('Record');
    expect(await screen.findByText('Enter an amount greater than 0.')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Amount $'), '50.25');
    click('Record');
    expect(await screen.findByText('Pick an invoice.')).toBeInTheDocument();
    expect(inputs('payment-record')).toEqual([]);
    type(screen.getAllByRole('combobox')[0], 'i1');
    click('Record');
    await waitFor(() => expect(inputs('payment-record')).toEqual([{ amount: 50.25, method: 'check', invoiceId: 'i1', matterId: undefined, memo: undefined }]));
    await waitFor(() => expect(screen.getByPlaceholderText('Amount $')).toHaveValue(null));
  });

  it('a refused payment keeps the form and says why', async () => {
    replies['payment-record'] = refuse('invoice already paid');
    mount(<PaymentsPanel />);
    click(/Matter/);
    await screen.findByRole('option', { name: MATTER.name });
    type(screen.getAllByRole('combobox')[0], 'm1');
    type(screen.getByPlaceholderText('Amount $'), '20');
    click('Record');
    expect(await screen.findByText('invoice already paid')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Amount $')).toHaveValue(20);
  });
});

describe('TrustAccountsPanel', () => {
  beforeEach(() => {
    replies['trust-accounts-list'] = ok({ accounts: [{ id: 't1', name: 'Client IOLTA', isIOLTA: true }] });
    replies['trust-balance'] = ok({ total: 500, byMatter: [{ matterId: 'm1', matterName: MATTER.name, clientName: '', deposits: 500, disbursements: 0, balance: 500 }] });
    replies['trust-reconcile'] = ok({ bookBalance: 500, clientLedgerTotal: 500, bankBalance: null, state: 'not_reconciled_yet', reconciled: false, warnings: [] });
  });

  it('never saves a blank bank balance as zero', async () => {
    mount(<TrustAccountsPanel />);
    expect(await screen.findByText(/Not reconciled yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save reconciliation' })).toBeDisabled();
    type(screen.getByPlaceholderText('Bank statement balance'), '500');
    click('Save reconciliation');
    await waitFor(() => expect(inputs('trust-reconcile')).toContainEqual({ accountId: 't1', bankBalance: 500 }));
  });

  it('shows a refused disbursement and keeps what was typed', async () => {
    replies['trust-disburse'] = refuse('Insufficient client funds');
    mount(<TrustAccountsPanel />);
    await screen.findByText(/Not reconciled yet/);
    click('Transaction');
    type(screen.getByDisplayValue('Deposit (retainer)'), 'disbursement');
    type(screen.getByDisplayValue('Matter *'), 'm1');
    type(screen.getByPlaceholderText('Amount *'), '900');
    type(screen.getByPlaceholderText('Payee'), 'Court clerk');
    fireEvent.click(screen.getByPlaceholderText('Memo').parentElement!.querySelector('button')!);
    expect(await screen.findByText('Insufficient client funds')).toBeInTheDocument();
    expect(inputs('trust-disburse')).toEqual([expect.objectContaining({ accountId: 't1', matterId: 'm1', amount: 900, payee: 'Court clerk' })]);
    expect(screen.getByPlaceholderText('Amount *')).toHaveValue(900);
  });

  it('opens an account and keeps only the last four digits', async () => {
    mount(<TrustAccountsPanel />);
    await screen.findByText(/Not reconciled yet/);
    click('Account');
    type(screen.getByPlaceholderText(/Account name/), 'Second IOLTA');
    type(screen.getByPlaceholderText('Last 4 of account'), '12-3456');
    click('Open trust account');
    await waitFor(() => expect(inputs('trust-account-create')).toEqual([{ name: 'Second IOLTA', bankName: '', accountNumber: '1234' }]));
  });
});

describe('ReportsPanel', () => {
  const report = { matterId: 'm1', matterName: MATTER.name, workedValue: 1200, workedHours: 4, billableHours: 3, billedValue: 900, collectedValue: 450, realizationRate: 0.75, collectionRate: 0.5, overallRate: 0.375, utilizationRate: 0.75, unbilledValue: 300, uncollectedValue: 450,
    budget: { matterId: 'm1', matterName: '', budgetAmount: 1000, budgetHours: 10, alertThreshold: 0.8, note: '' }, budgetStatus: { consumedFraction: 1.2, remaining: -200, overBudget: true, alert: true, hoursConsumedFraction: 0.4 } };

  it('shows an over-budget matter as over, and saves a new budget', async () => {
    replies['realization-rollup'] = ok({ matters: [{ matterId: 'm1', matterName: MATTER.name, status: 'open', worked: 1200, billed: 900, collected: 450, realizationRate: 0.75, collectionRate: 0.5, budgetAmount: 1000, overBudget: true }],
      totals: { worked: 1200, billed: 900, collected: 450, firmRealizationRate: 0.75, firmCollectionRate: 0.5, mattersOverBudget: 1 } });
    replies['budget-report'] = ok(report);
    mount(<ReportsPanel />);
    expect(await screen.findByText('1 matter(s) over budget')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('cell', { name: /Harbour/ }));
    expect(await screen.findByText('$200.00 over')).toBeInTheDocument();
    expect(screen.getByText(/120%/)).toHaveTextContent('over budget');
    const amount = screen.getByDisplayValue('1000');
    type(amount, '-5');
    click('Update budget');
    expect(await screen.findByText('Budget amount must be a non-negative number.')).toBeInTheDocument();
    expect(inputs('budget-set')).toEqual([]);
    type(amount, '2000');
    click('Update budget');
    await waitFor(() => expect(inputs('budget-set')).toEqual([{ matterId: 'm1', budgetAmount: 2000, budgetHours: 10, alertThreshold: 0.8, note: '' }]));
  });
});

describe('InvoicesPanel', () => {
  it('bills unbilled time on a matter, marks paid, and saves the letterhead', async () => {
    replies['invoices-list'] = ok({ invoices: [{ id: 'i1', number: 'INV-1', matterId: 'm1', matterName: 'Harbour', clientName: 'Harbour LLC', issuedAt: '2026-12-01', dueAt: '2026-12-31', lineItems: [], subtotal: 100, taxRate: 0, tax: 0, total: 100, status: 'open' }] });
    mount(<InvoicesPanel />);
    expect(await screen.findByText('$100.00 open')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    await waitFor(() => expect(inputs('invoices-mark-paid')).toEqual([{ id: 'i1' }]));
    click(/Set your letterhead/);
    type(screen.getByLabelText('Firm name'), 'Ada Law');
    click('Save letterhead');
    await waitFor(() => expect(inputs('firm-profile-set')).toEqual([expect.objectContaining({ name: 'Ada Law' })]));
    act(() => setOpenMatter('m1'));
    replies['invoices-from-time'] = refuse('no unbilled time');
    const bill = screen.getByText(/Bill all unbilled time/).parentElement!;
    fireEvent.click(within(bill).getByRole('button'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'no unbilled time'));
    expect(inputs('invoices-from-time')).toEqual([{ matterId: 'm1', taxRate: 0 }]);
  });
});

describe('MatterCourtList and the open-matter chip', () => {
  it('lists only matters with court details, with the next upcoming date', async () => {
    replies['matters-list'] = ok({ matters: [MATTER, { id: 'm2', name: 'Will drafting', status: 'open' }] });
    replies['calendar-list'] = ok({ events: [
      { id: 'e1', matterId: 'm1', title: 'Old hearing', date: '2000-01-01' },
      { id: 'e3', matterId: 'm1', title: 'Trial', date: '2999-05-01' },
      { id: 'e2', matterId: 'm1', title: 'Motion hearing', date: '2999-01-01' },
    ] });
    const open = vi.fn();
    mount(<><MatterCourtList onOpenMatter={open} /><OpenMatterChip /></>);
    expect(await screen.findByText('Next: Motion hearing, 2999-01-01')).toBeInTheDocument();
    expect(screen.queryByText('Will drafting')).not.toBeInTheDocument();
    click(MATTER.name);
    expect(open).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('open-matter-chip')).toHaveTextContent(`Working on: ${MATTER.name}`));
    click('Clear open matter');
    expect(screen.queryByTestId('open-matter-chip')).not.toBeInTheDocument();
  });
});

describe('Text screens report only what the server found', () => {
  it('compliance: running, stage and result follow the real run', async () => {
    let settle: (v: unknown) => void = () => {};
    replies['check-compliance'] = new Promise((r) => { settle = r; });
    mount(<ComplianceScreener />);
    type(screen.getByPlaceholderText(/Describe a proposed action/), 'sell personal data');
    click('Screen');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Screen' })).toBeDisabled());
    const runId = h.lensRun.mock.calls.at(-1)![3];
    act(() => { h.subs.get('macro:started')!({ runId }); h.subs.get('macro:stage')!({ runId, stage: 'rules' }); h.subs.get('macro:completed')!({ runId, ms: 12 }); });
    expect(screen.queryByText(/rule\(s\) matched/)).not.toBeInTheDocument();
    await act(async () => settle(ok({ passed: false, violations: ['GDPR hit'], checkedAt: '2026-12-01T00:00:00Z' })));
    expect(await screen.findByText('1 rule(s) matched')).toBeInTheDocument();
    expect(screen.getByText('• GDPR hit')).toBeInTheDocument();
  });

  it('compliance: a dropped request is an error, not a pass', async () => {
    replies['check-compliance'] = Promise.reject(new Error('offline'));
    mount(<ComplianceScreener />);
    type(screen.getByPlaceholderText(/Describe a proposed action/), 'x');
    click('Screen');
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
    expect(screen.queryByText('No rule matched')).not.toBeInTheDocument();
  });

  it('coverage: sends only the frameworks picked', async () => {
    replies.analyze = ok({ overallRisk: 'high', totalDrafts: 0, totalCitations: 0, analysis: [{ framework: 'GDPR', status: 'needs_review', risk: 'high', coverage: 0.5, matchedKeywords: ['consent'], citationCount: 0, lastChecked: '' }] });
    mount(<FrameworkCoverage />);
    click('DMCA');
    type(screen.getByPlaceholderText(/Paste a policy/), 'consent');
    click('Analyze coverage');
    expect(await screen.findByText(/50% keyword coverage/)).toBeInTheDocument();
    expect(inputs('analyze')).toEqual([{ body: 'consent', frameworks: ['GDPR', 'CCPA', 'EU AI Act'], citations: [], drafts: [] }]);
  });
});

describe('LawFeed', () => {
  it('shows live questions, and says so when the source is down', async () => {
    h.lookup.mockResolvedValueOnce({ items: [{ question_id: 1, title: 'Is this a contract?', link: 'https://law.stackexchange.com/q/1', score: 4, answer_count: 2, view_count: 9, is_answered: true, tags: ['contract'], accepted_answer_id: 3 }] });
    mount(<LawFeed />);
    expect(await screen.findByText('Is this a contract?')).toBeInTheDocument();
    h.lookup.mockRejectedValue(new Error('down'));
    type(screen.getByRole('combobox'), 'tort');
    expect(await screen.findByText(/Stack Exchange unavailable right now/)).toBeInTheDocument();
    expect(screen.queryByText('Is this a contract?')).not.toBeInTheDocument();
  });
});

describe('LawContracts', () => {
  const contract = { id: 'c1', title: 'Supply deal', type: 'services', counterparty: 'Acme', status: 'draft', value: 100, clauses: [{ id: 'k1', category: 'general', title: 'Term', text: '12 months' }], signatures: [], versions: [], approvals: [] };

  it('refuses a bad value, creates, reviews, adds a clause and changes status', async () => {
    replies['contract-list'] = ok({ contracts: [{ ...contract, clauseCount: 1 }] });
    replies['contract-detail'] = ok({ contract });
    replies['contract-create'] = ok({ contract });
    replies['clause-library'] = ok({ library: { liability: [{ title: 'Liability cap', text: 'Capped at fees.' }] } });
    replies['contract-review'] = ok({ grade: 'high-risk', riskScore: 80, findings: [{ severity: 'high', message: 'No liability cap' }] });
    mount(<LawContracts />);
    fireEvent.click(await screen.findByRole('button', { name: 'New contract' }));
    expect(screen.getByLabelText('Contract value')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Contract title'), 'Supply deal');
    type(screen.getByLabelText('Contract value'), 'abc');
    const create = screen.getByRole('button', { name: /^Create/ });
    fireEvent.click(create);
    expect(await screen.findByText('Value has to be a number, zero or more.')).toBeInTheDocument();
    expect(inputs('contract-create')).toEqual([]);
    type(screen.getByLabelText('Contract value'), '100');
    fireEvent.click(create);
    await waitFor(() => expect(inputs('contract-create')).toEqual([expect.objectContaining({ title: 'Supply deal', value: 100 })]));
    fireEvent.click(await screen.findByRole('button', { name: /Liability cap/ }));
    await waitFor(() => expect(inputs('clause-add')).toEqual([{ contractId: 'c1', category: 'liability', title: 'Liability cap', text: 'Capped at fees.' }]));
    click('Review risk');
    expect(await screen.findByText(/No liability cap/)).toBeInTheDocument();
    type(screen.getByLabelText('Mark contract as'), 'terminated');
    await waitFor(() => expect(inputs('contract-update')).toEqual([{ id: 'c1', status: 'terminated' }]));
  });
});

describe('MattersRoom', () => {
  it('sends each dashboard tile to the room that holds it', async () => {
    replies['dashboard-summary'] = ok({ openMatters: 2, unbilledTime: 100, unbilledHours: 1.5, openInvTotal: 50, overdueInvoices: 1, trustBalance: 0, runningTimers: 0, upcomingEvents: [], contactCount: 0 });
    const go = vi.fn();
    mount(<MattersRoom onNavigate={go} />);
    fireEvent.click(await screen.findByText('1.50 hrs'));
    expect(go).toHaveBeenLastCalledWith('time');
    fireEvent.click(screen.getByText('Open matters'));
    expect(go).toHaveBeenLastCalledWith('matters');
  });
});

describe('Chambers rooms mount their real panels', () => {
  it.each([
    ['Docket', <DocketRoom key="d" />, ['Cases', 'Calendar', 'Case outcomes', 'Case analytics']],
    ['Intake', <IntakeConflictsRoom key="i" />, ['Intake', 'Conflicts', 'Ethics review', 'Compliance']],
    ['Time & Trust', <TimeTrustRoom key="t" />, ['Time', 'Bills', 'Payments', 'Trust accounts', 'Reports']],
    ['Matters', <MattersRoom key="m" />, ['Today in chambers', 'Matters', 'Contacts', 'Dispute resolution desk']],
  ])('%s', async (_name, room, titles) => {
    mount(room);
    for (const t of titles) expect(screen.getAllByRole('heading', { name: t }).length).toBeGreaterThan(0);
    await waitFor(() => expect(h.lensRun).toHaveBeenCalled());
  });
});
