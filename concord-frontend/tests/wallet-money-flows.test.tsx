import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  lensRun: vi.fn(),
  user: { username: 'tester' } as { username: string } | null,
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: h.get, post: h.post },
  lensRun: h.lensRun,
  apiHelpers: {
    economy: {
      connectStatus: async () => ({ data: { connected: true, onboardingComplete: true } }),
      withdrawals: async () => ({
        data: { withdrawals: [{ id: 'w1', amount: 40, fee: 0.8, net: 39.2, status: 'pending', created_at: '2026-12-01T00:00:00Z' }] },
      }),
    },
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/components/wallet/WalletCapturesPanel', () => ({ WalletCapturesPanel: () => null }));
vi.mock('@/components/wallet/WalletReceiptMenu', () => ({
  WalletReceiptMenu: ({ receipt }: { receipt: { kind: string; batchId: string } }) => <span>{`receipt ${receipt.kind} ${receipt.batchId}`}</span>,
}));
vi.mock('@/components/viz', () => ({ ChartKit: ({ data }: { data: unknown[] }) => <span>{`chart ${JSON.stringify(data)}`}</span> }));

import { TransferFlow } from '@/components/wallet/TransferFlow';
import { WalletActivityPanel } from '@/components/wallet/WalletActivityPanel';
import { WalletEarningsPanel } from '@/components/wallet/WalletEarningsPanel';
import { WalletParityHub } from '@/components/wallet/WalletParityHub';
import { WalletPayPanel } from '@/components/wallet/WalletPayPanel';
import { WalletReceivePanel } from '@/components/wallet/WalletReceivePanel';

const HISTORY = [
  { id: 't3', type: 'TIP', amount: 25, description: 'Tip from Ada', from_user_id: 'ada', to_user_id: 'me', status: 'complete', created_at: '2026-12-03T00:00:00Z' },
  { id: 't2', type: 'TRANSFER', amount: 10, description: 'Lunch, with "Bo"', from_user_id: 'me', to_user_id: 'bo', status: 'complete', created_at: '2026-12-02T00:00:00Z' },
  { id: 't1', type: 'ROYALTY_PAYOUT', amount: 7, description: 'Royalty on Loop', to_user_id: 'me', status: 'complete', created_at: '2026-12-01T00:00:00Z' },
];
const SUMMARY = {
  balance: 100, eligibleCashOut: 60, onHold: 25, nextReleaseAt: null,
  earnings: { sales: 30, royalties: 7, tips: 48, total: 85, pending: 25 },
};
let routes: Record<string, unknown>;
let macros: Record<string, unknown>;

const ok = (result: unknown) => ({ data: { ok: true, result } });
const refuse = (error: string) => ({ data: { ok: false, error } });
const macroCalls = (name: string) => h.lensRun.mock.calls.filter((c) => c[1] === name).map((c) => c[2]);
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function mount(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  h.get.mockReset();
  h.post.mockReset();
  h.lensRun.mockReset();
  h.user = { username: 'tester' };
  localStorage.clear();
  window.history.replaceState({}, '', '/lenses/wallet');
  routes = {
    '/api/economy/balance': { balance: 100 },
    '/api/economy/ledger-summary': SUMMARY,
    '/api/economy/history': { userId: 'me', transactions: HISTORY },
    '/api/economy/test-credit': { ok: true, available: false, gross: null },
    '/api/social/users/search': { users: [{ id: 'u_ada', username: 'ada', displayName: 'Ada Lovelace' }] },
  };
  macros = { whoami: ok({ actor: { userId: 'me' } }) };
  h.get.mockImplementation(async (url: string, cfg?: { params?: { q?: string } }) => {
    if (url === '/api/economy/resolve-recipient') {
      const q = (cfg?.params?.q ?? '').replace(/^@/, '');
      return { data: q === 'ghost' ? { ok: false, error: 'unknown_user' } : { ok: true, user: { id: `u_${q}`, displayName: q, username: q } } };
    }
    if (!(url in routes)) throw new Error(`unexpected GET ${url}`);
    return { data: routes[url] };
  });
  h.lensRun.mockImplementation(async (_d: string, name: string) => macros[name] ?? ok({}));
});
afterEach(() => vi.restoreAllMocks());

describe('TransferFlow — writing an entry', () => {
  async function toConfirm(amount: string, onSuccess = vi.fn()) {
    mount(<TransferFlow balance={100} onSuccess={onSuccess} />);
    type(screen.getByLabelText('Recipient'), '@ada');
    type(screen.getByLabelText('Amount'), amount);
    type(screen.getByLabelText('Note (optional)'), ' lunch ');
    click(`Send ${amount} CC`);
    await screen.findByRole('heading', { name: 'Confirm transfer' });
    return onSuccess;
  }

  it('sends cents intact to the resolved id, once, and only after confirm', async () => {
    h.post.mockResolvedValue({ data: { ok: true } });
    const onSuccess = await toConfirm('12.75');
    expect(h.post).not.toHaveBeenCalled();
    click('Write this entry');
    expect(await screen.findByRole('heading', { name: 'Transfer complete' })).toBeInTheDocument();
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post.mock.calls[0].slice(0, 2)).toEqual([
      '/api/economy/transfer',
      { to: 'u_ada', amount: 12.75, metadata: { note: 'lunch' } },
    ]);
    // Typed circulation settles at 0% (ruled): they receive the full 12.75.
    expect(screen.getByText('12.75 CC')).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    click('Done');
    expect(screen.getByLabelText('Amount')).toHaveValue('');
  });

  it('a server refusal is shown as a failure, never as a completed transfer', async () => {
    h.post.mockResolvedValue({ data: { ok: false, error: 'insufficient_balance' } });
    const onSuccess = await toConfirm('5');
    click('Write this entry');
    expect(await screen.findByRole('alert')).toHaveTextContent('insufficient balance');
    expect(screen.queryByText('Transfer complete')).not.toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
    click('Try again');
    expect(screen.getByLabelText('Amount')).toHaveValue('5');
  });

  it('a dropped connection reads as failed', async () => {
    h.post.mockRejectedValue(new Error('offline'));
    await toConfirm('5');
    click('Write this entry');
    expect(await screen.findByRole('alert')).toHaveTextContent('Transfer failed. Please try again.');
  });

  it('a receive link prefills the send but moves nothing', () => {
    window.history.replaceState({}, '', '/lenses/wallet?pay=%40ada&amount=12.75&note=reel');
    mount(<TransferFlow balance={100} onSuccess={vi.fn()} />);
    expect(screen.getByLabelText('Recipient')).toHaveValue('@ada');
    expect(screen.getByLabelText('Amount')).toHaveValue('12.75');
    expect(screen.getByLabelText('Note (optional)')).toHaveValue('reel');
    expect(h.post).not.toHaveBeenCalled();
  });

  it('picking a suggestion fills the @handle', async () => {
    mount(<TransferFlow balance={100} mode="modal" onSuccess={vi.fn()} />);
    type(screen.getByLabelText('Recipient'), 'ad');
    const list = await screen.findByRole('list', { name: 'Recipient suggestions' });
    fireEvent.click(within(list).getByRole('button', { name: /Ada Lovelace/ }));
    expect(screen.getByLabelText('Recipient')).toHaveValue('@ada');
    expect(screen.queryByRole('list', { name: 'Recipient suggestions' })).not.toBeInTheDocument();
  });
});

describe('Requests, recurring sends and splits', () => {
  const request = (over: object) => ({
    id: 'r1', kind: 'request', requesterId: 'bo', payerId: 'me', amount: 9, note: 'Taxi', emoji: '', lineItems: [],
    dueDate: null, payLink: '/pay/r1', status: 'pending', createdAt: '', paidAt: null, ...over,
  });

  it('only the payer can pay or decline; only the requester can cancel', async () => {
    macros.requestList = ok({ requests: [request({}), request({ id: 'r2', requesterId: 'me', payerId: 'bo', note: 'Rent' })], outstandingTotal: 18 });
    mount(<WalletPayPanel />);
    await screen.findByText('Taxi');
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Pay' })).toHaveLength(1));
    expect(screen.getAllByRole('button', { name: 'Decline' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    click('Cancel');
    await waitFor(() => expect(macroCalls('requestUpdate')).toEqual([{ id: 'r2', status: 'canceled' }]));
  });

  it('a refused payment says nothing was marked paid', async () => {
    macros.requestList = ok({ requests: [request({})], outstandingTotal: 9 });
    macros.requestUpdate = refuse('insufficient_balance');
    mount(<WalletParityHub />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pay' }));
    expect(await screen.findByText('Not enough Concord Coin. Nothing was marked paid.')).toBeInTheDocument();
  });

  it('a paid request without a ledger batch is flagged, with one it offers a receipt', async () => {
    macros.requestList = ok({ requests: [request({ status: 'paid' }), request({ id: 'r2', status: 'paid', transfer: { batchId: 'b7' } })], outstandingTotal: 0 });
    mount(<WalletParityHub />);
    expect(await screen.findByText(/Marked paid without a ledger batch/)).toBeInTheDocument();
    expect(screen.getByText('receipt request b7')).toBeInTheDocument();
  });

  it('a request validates, resolves the person, then is created', async () => {
    mount(<WalletParityHub />);
    await screen.findByText('No money requests yet');
    click('Send request');
    expect(await screen.findByText('Enter who should pay')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Payer @username'), '@ghost');
    click('Send request');
    expect(await screen.findByText('Amount must be a number greater than 0.')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Amount (CC)'), '9');
    click('Send request');
    expect(await screen.findByText(/Unknown user/)).toBeInTheDocument();
    expect(macroCalls('requestCreate')).toEqual([]);
    type(screen.getByPlaceholderText('Payer @username'), '@ada');
    click('Send request');
    await waitFor(() => expect(macroCalls('requestCreate')).toEqual([
      { payerId: 'u_ada', amount: 9, note: '', emoji: '', invoice: false, lineItems: [] },
    ]));
  });

  it('an invoice totals its line items', async () => {
    mount(<WalletParityHub />);
    await screen.findByText('No money requests yet');
    fireEvent.click(screen.getByLabelText('Itemized invoice'));
    click('Add line item');
    type(screen.getByPlaceholderText('Payer @username'), '@ada');
    screen.getAllByPlaceholderText('Line item').forEach((el, i) => type(el, ['Edit', 'Mix'][i]));
    screen.getAllByPlaceholderText('Amount').forEach((el, i) => type(el, ['12.5', '7.5'][i]));
    click('Send invoice');
    await waitFor(() => expect(macroCalls('requestCreate')).toEqual([
      expect.objectContaining({ amount: 20, invoice: true, lineItems: [{ description: 'Edit', amount: 12.5 }, { description: 'Mix', amount: 7.5 }] }),
    ]));
  });

  it('recurring: creates, sends now with an honest refusal, pauses and deletes', async () => {
    macros.scheduleList = ok({
      schedules: [{ id: 's1', recipientId: 'bo', amount: 5, frequency: 'weekly', note: 'Rent', nextRunAt: '2026-12-30', status: 'active', lastError: 'ledger_unavailable', lastTransfer: { batchId: 'b9' } }],
      monthlyCommitted: 20,
    });
    macros.scheduleSendNow = refuse('insufficient_balance');
    mount(<WalletParityHub />);
    click('Recurring');
    expect(await screen.findByText('receipt schedule b9')).toBeInTheDocument();
    expect(screen.getByText('The ledger is unavailable. Nothing was marked paid.')).toBeInTheDocument();
    click('Send now');
    expect(await screen.findByText('Not enough Concord Coin. Nothing was marked paid.')).toBeInTheDocument();
    click('Pause');
    await waitFor(() => expect(macroCalls('scheduleUpdate')).toEqual([{ id: 's1', status: 'paused' }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete schedule' }));
    await waitFor(() => expect(macroCalls('scheduleDelete')).toEqual([{ id: 's1' }]));
    type(screen.getByPlaceholderText('Recipient @username'), '@ada');
    type(screen.getByPlaceholderText('Amount (CC)'), '3');
    click('Schedule transfer');
    await waitFor(() => expect(macroCalls('scheduleCreate')).toEqual([{ recipientId: 'u_ada', amount: 3, frequency: 'monthly', note: '' }]));
  });

  it('splits: one unknown person stops the split; paying a share names that member', async () => {
    macros.splitList = ok({
      splits: [{
        id: 'sp1', creatorId: 'bo', title: 'Dinner', total: 30, note: '', status: 'open', createdAt: '',
        shares: [
          { userId: 'bo', amount: 10, paid: true, paidAt: null, settlement: 'covered' },
          { userId: 'cy', amount: 10, paid: true, paidAt: null, settlement: 'ledger', transfer: { batchId: 'b3' } },
          { userId: 'me', amount: 10, paid: false, paidAt: null },
        ],
      }],
    });
    mount(<WalletParityHub />);
    click('Split');
    expect(await screen.findByText(/30 CC · owed 10 CC/)).toBeInTheDocument();
    expect(screen.getByText('receipt split b3')).toBeInTheDocument();
    click('Pay share');
    await waitFor(() => expect(macroCalls('splitSettle')).toEqual([{ id: 'sp1', memberId: 'me' }]));
    await screen.findByText(/owed 10 CC/);
    type(screen.getByPlaceholderText('Total amount (CC)'), '30');
    type(screen.getByPlaceholderText('Participant @usernames, comma-separated'), '@ada, @ghost');
    click('Create split');
    expect(await screen.findByText(/Unknown user: @ghost/)).toBeInTheDocument();
    expect(macroCalls('splitCreate')).toEqual([]);
    type(screen.getByPlaceholderText('Participant @usernames, comma-separated'), '@ada, @cy');
    click('Create split');
    await waitFor(() => expect(macroCalls('splitCreate')).toEqual([{ title: 'Split', total: 30, participants: ['u_ada', 'u_cy'], note: '' }]));
  });
});

describe('WalletReceivePanel', () => {
  it('link, copy and QR all carry the requested amount', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mount(<WalletReceivePanel />);
    type(screen.getByLabelText(/Request amount/), '12.75abc');
    type(screen.getByLabelText('Note (optional)'), 'reel');
    expect(screen.getByLabelText(/Request amount/)).toHaveValue('12.75');
    click('Copy link');
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
    const link = writeText.mock.calls[0][0] as string;
    expect(new URL(link).searchParams.get('pay')).toBe('@tester');
    expect(new URL(link).searchParams.get('amount')).toBe('12.75');
    const qr = await QRCode.toDataURL(link, { width: 440, margin: 2 });
    await waitFor(() => expect(screen.getByRole('img', { name: /QR code/ }).getAttribute('src') === qr).toBe(true));
    expect(await screen.findByText(/25\.00 CC of earnings currently on hold/)).toBeInTheDocument();
  });

  it('signed out: no link and no QR', () => {
    h.user = null;
    mount(<WalletReceivePanel />);
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeDisabled();
    expect(screen.getByText('Your QR appears once you are signed in.')).toBeInTheDocument();
  });
});

describe('WalletEarningsPanel', () => {
  it('lists only money earned, leaves sends out, and routes to cash out', async () => {
    macros.spendingInsights = ok({
      hasData: true, totalSpent: 10, totalReceived: 32, net: 22, averageMonthly: 10, trend: 'stable',
      byCategory: [{ category: 'Food', total: 10, count: 1, percent: 100 }], monthSeries: [{ month: '2026-12', spent: 10 }],
      topCategory: { category: 'Food', total: 10, count: 1, percent: 100 },
    });
    const onNavigate = vi.fn();
    mount(<WalletEarningsPanel onNavigate={onNavigate} />);
    const entries = screen.getByRole('region', { name: 'Earning entries' });
    expect(await within(entries).findByText('Tip from Ada')).toBeInTheDocument();
    expect(within(entries).getByText('Royalty on Loop')).toBeInTheDocument();
    expect(within(entries).queryByText(/Lunch/)).not.toBeInTheDocument();
    expect(await screen.findByText('Payouts active')).toBeInTheDocument();
    expect(await screen.findByText('Spending by month')).toBeInTheDocument();
    click('Cash out earned CC');
    expect(onNavigate).toHaveBeenCalledWith('cashout');
  });
});

describe('WalletActivityPanel', () => {
  it('signs entries by direction, searches, and remembers the search', async () => {
    const view = mount(<WalletActivityPanel />);
    expect(await screen.findByText('Tip from Ada')).toBeInTheDocument();
    expect(screen.getByText('-10.00 CC')).toBeInTheDocument();
    type(screen.getByLabelText('Search transactions'), 'royalty');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Tip from Ada')).not.toBeInTheDocument();
    view.unmount();
    mount(<WalletActivityPanel />);
    expect(screen.getByLabelText('Search transactions')).toHaveValue('royalty');
    click('Clear search');
    expect(await screen.findByText('Tip from Ada')).toBeInTheDocument();
  });

  it('the CSV statement holds the visible rows, with quotes escaped', async () => {
    let csv: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { csv = b; return 'blob:x'; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount(<WalletActivityPanel />);
    await screen.findByText('Tip from Ada');
    click('Statement');
    const text = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(csv!); });
    const lines = text.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain('t2,TRANSFER,-10');
    expect(lines[2]).toContain('"Lunch, with ""Bo"""');
  });

  it('the withdrawals tab asks the server for withdrawals and shows their status', async () => {
    mount(<WalletActivityPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Withdrawals' }));
    expect(await screen.findByText('(fee: 0.8)')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
    await waitFor(() => expect(h.get).toHaveBeenCalledWith('/api/economy/history', { params: { type: 'withdrawal', limit: 25, offset: 0 } }));
  });
});
