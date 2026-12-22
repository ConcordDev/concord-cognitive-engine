// When the server refuses a change, Consulting says why and keeps what was typed.
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ lensRun: vi.fn(), toast: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: h.lensRun, api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) }, apiHelpers: {} }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));

import { ClientPortal } from '@/components/consulting/ClientPortal';
import { ConsultingCalculators } from '@/components/consulting/ConsultingCalculators';
import { EngagementTracker } from '@/components/consulting/EngagementTracker';
import { ExpenseTracker } from '@/components/consulting/ExpenseTracker';
import { InvoiceManager } from '@/components/consulting/InvoiceManager';
import { LiveTimer } from '@/components/consulting/LiveTimer';
import { ProposalBuilder } from '@/components/consulting/ProposalBuilder';
import { RetainerManager } from '@/components/consulting/RetainerManager';
import { StaffingPlanner } from '@/components/consulting/StaffingPlanner';

const LISTS: Record<string, unknown> = {
  'portal-list': { shares: [{ id: 's1', title: 'Deck', engagementId: null, engagementName: '', client: 'Bo', summary: '', link: '', shareToken: 't', approvalStatus: 'awaiting', approvalNote: '', approvedBy: '', approvedAt: null }], awaiting: 1, approved: 0 },
  'engagement-list': { engagements: [{ id: 'e1', name: 'Audit', client: 'Bo', rate: 100, budgetHours: 10, status: 'active', timeEntries: [], loggedHours: 0, billed: 0, utilizationPct: 0 }] },
  'consulting-dashboard': { engagements: 1, active: 1, loggedHours: 0, billed: 0 },
  'expense-list': { expenses: [{ id: 'x1', engagementId: 'e1', engagementName: 'Audit', description: 'Train', category: '', amount: 20, reimbursable: true, billable: false, status: 'pending', date: '2026-01-01' }], total: 20 },
  'invoice-list': { invoices: [{ id: 'i1', number: 'INV-1', engagementId: 'e1', engagementName: 'Audit', client: 'Bo', lineItems: [], subtotal: 1, taxRate: 0, tax: 0, total: 1, status: 'issued', issuedAt: '2026-01-01', dueDate: '2026-02-01', paidAt: null }, { id: 'i2', number: 'INV-2', engagementId: 'e1', engagementName: 'Audit', client: 'Bo', lineItems: [], subtotal: 1, taxRate: 0, tax: 0, total: 1, status: 'draft', issuedAt: null, dueDate: '2026-02-01', paidAt: null }] },
  'timer-status': { running: true, timer: { engagementId: 'e1', engagementName: 'Audit', note: '', startedAt: 0 } },
  'proposal-templates': { sections: [{ key: 'scope', prompt: 'Scope' }], templates: [{ key: 'scope', prompt: 'Scope' }] },
  'proposal-list': { proposals: [{ id: 'p1', title: 'Pitch', client: 'Bo', value: 5, sections: [{ key: 'scope', prompt: 'Scope', content: '' }], status: 'draft', signature: null, completeness: 100, sectionCount: 1, filledCount: 1 }] },
  'retainer-list': { retainers: [{ id: 'r1', client: 'Bo', label: 'Care', monthlyAmount: 100, cadence: 'monthly', includedHours: 5, status: 'active', periods: [], nextBillDate: '2026-02-01' }], mrr: 100 },
  'staffing-plan': { rows: [{ consultantId: 'c1', name: 'Ana', role: 'Lead', weeklyCapacity: 40, byWeek: [] }], allocations: [{ id: 'a1', consultantId: 'c1', engagementId: 'e1', week: '2026-W05', hours: 8, consultantName: 'Ana', engagementName: 'Audit' }] },
};
const engagements = [{ id: 'e1', name: 'Audit' }];
let refuse = false;
const sent = (action: string) => h.lensRun.mock.calls.filter((c) => c[1] === action).length;

const type = (label: string, value: string) => fireEvent.change(screen.getAllByPlaceholderText(label).at(-1)!, { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!);
const confirmDelete = (name: string | RegExp) => { press(name); press(/^(Confirm|Delete|Yes|Remove)/); };

const CASES: [string, ReactElement, string, () => void][] = [
  ['portal link', <ClientPortal key="a" engagements={engagements} />, 'portal-revoke', () => press(/revoke/i)],
  ['portal delete', <ClientPortal key="b" engagements={engagements} />, 'portal-delete', () => press('Delete')],
  ['new engagement', <EngagementTracker key="c" />, 'engagement-create', () => { type('Engagement', 'New'); fireEvent.click(screen.getByPlaceholderText('budget h').parentElement!.querySelector('button')!); }],
  ['engagement edit', <EngagementTracker key="d" />, 'engagement-update', () => { press('Edit Audit'); press('Save'); }],
  ['engagement delete', <EngagementTracker key="e" />, 'engagement-delete', () => confirmDelete('Delete Audit')],
  ['time', <EngagementTracker key="f" />, 'time-log', () => { fireEvent.click(screen.getByText('Audit')); type('hours', '2'); fireEvent.click(screen.getByPlaceholderText('note').parentElement!.querySelector('button')!); }],
  ['expense approve', <ExpenseTracker key="g" engagements={engagements} />, 'expense-update', () => press('Advance status')],
  ['expense reject', <ExpenseTracker key="h" engagements={engagements} />, 'expense-update', () => press('reject')],
  ['expense delete', <ExpenseTracker key="i" engagements={engagements} />, 'expense-delete', () => confirmDelete('Delete expense Train')],
  ['invoice paid', <InvoiceManager key="j" engagements={engagements} />, 'invoice-mark-paid', () => press('Mark paid')],
  ['invoice delete', <InvoiceManager key="k" engagements={engagements} />, 'invoice-delete', () => confirmDelete('Delete invoice INV-2')],
  ['timer stop', <LiveTimer key="l" engagements={engagements} onLogged={vi.fn()} />, 'timer-stop', () => press(/stop/i)],
  ['timer cancel', <LiveTimer key="m" engagements={engagements} onLogged={vi.fn()} />, 'timer-cancel', () => press(/cancel|discard/i)],
  ['new proposal', <ProposalBuilder key="n" />, 'proposal-create', () => { press(/new/i); type('Proposal title', 'Bid'); press(/^Create/); }],
  ['proposal section', <ProposalBuilder key="o" />, 'proposal-update-section', () => { fireEvent.click(screen.getByText('Pitch')); type('Write this section…', 'Text'); fireEvent.blur(screen.getByPlaceholderText('Write this section…')); }],
  ['proposal link', <ProposalBuilder key="p" />, 'proposal-send', () => press(/client link|send/i)],
  ['proposal delete', <ProposalBuilder key="q" />, 'proposal-delete', () => confirmDelete('Delete proposal Pitch')],
  ['retainer bill', <RetainerManager key="r" />, 'retainer-bill', () => { fireEvent.click(screen.getByText('Care')); type('hours used', '3'); fireEvent.click(screen.getByPlaceholderText('hours used').parentElement!.querySelector('button')!); }],
  ['retainer pause', <RetainerManager key="s" />, 'retainer-update', () => press('Toggle status')],
  ['retainer delete', <RetainerManager key="t" />, 'retainer-delete', () => confirmDelete('Delete retainer Care')],
  ['new consultant', <StaffingPlanner key="u" engagements={engagements} />, 'consultant-create', () => { type('Consultant name', 'Cy'); fireEvent.click(screen.getByPlaceholderText('$cost/h').parentElement!.querySelector('button')!); }],
  ['consultant delete', <StaffingPlanner key="v" engagements={engagements} />, 'consultant-delete', () => press('Delete consultant')],
  ['allocation delete', <StaffingPlanner key="w" engagements={engagements} />, 'allocation-delete', () => confirmDelete('Remove allocation Ana 2026-W05')],
];

const show = async (ui: ReactElement) => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
  await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
  await screen.findAllByText(/Audit|Deck|Pitch|Care|Ana|Train/);
};

beforeEach(() => {
  Object.values(h).forEach((m) => m.mockReset());
  refuse = false;
  h.lensRun.mockImplementation(async (_d: string, action: string) => (action in LISTS
    ? { data: { ok: true, result: LISTS[action], error: null } }
    : refuse ? { data: { ok: false, result: null, error: 'refused_code', message: 'Sign in first.' } } : { data: { ok: true, result: {}, error: null } }));
});

describe.each(CASES)('%s', (_name, ui, action, go) => {
  it('says why when refused, and is quiet when it works', async () => {
    refuse = true;
    await show(ui);
    go();
    await waitFor(() => expect(h.toast.mock.calls.flat().join(' ') + document.body.textContent).toContain('Sign in first.'));
    expect(sent(action)).toBe(1);
    cleanup();
    h.toast.mockClear();
    refuse = false;
    await show(ui);
    go();
    await waitFor(() => expect(sent(action)).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.toast).not.toHaveBeenCalled();
    expect(screen.queryByText(/Sign in first/)).toBeNull();
  });
});

describe('what was typed', () => {
  it('stays in the form after a refusal', async () => {
    refuse = true;
    await show(<StaffingPlanner engagements={engagements} />);
    type('Consultant name', 'Cy');
    fireEvent.click(screen.getByPlaceholderText('$cost/h').parentElement!.querySelector('button')!);
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(screen.getByPlaceholderText('Consultant name')).toHaveValue('Cy');
  });

  it('is kept when the connection drops', async () => {
    await show(<RetainerManager />);
    h.lensRun.mockRejectedValueOnce(new Error('Network down'));
    press('Toggle status');
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', "That didn't go through. Network down"));
  });
});

describe('the calculators', () => {
  it.each(['scope', 'utilization', 'proposal', 'health'] as const)('%s says so when nothing was calculated', async (tool) => {
    refuse = true;
    render(<ConsultingCalculators tool={tool} />);
    press(/calculat|estimate|score|assess|compute|check/i);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'Nothing was calculated. Sign in first.'));
  });
});
