/** The Coin Cabinet on screen: what it shows, what it sends to the server, and what it never offers. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
const saved: { name: string; rows: unknown[][] }[] = [];
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() }, lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/keep-file', async (orig) => ({ ...(await orig<typeof import('@/lib/keep-file')>()), saveFile: (name: string, rows: unknown[][]) => saved.push({ name, rows }) }));
import CoinCabinet, { plain, type Room } from '@/components/crypto/CoinCabinet';
import { gainRows } from '@/components/crypto/cabinet/ActivityRoom';
import type { CabinetData, Out } from '@/components/crypto/cabinet/kit';

const T = '2026-12-20T10:00:00.000Z';
const lot = (o = {}) => ({ id: 'l1', qty: 0.5, network: null, networkName: null, date: '2024-01-05', note: 'Kraken', paid: 10000, read: false, costMoved: false, from: null, ...o });
const out: Out = { id: 'o1', symbol: 'bitcoin', ticker: 'BTC', qty: 0.2, date: '2026-06-01', why: 'sold', whyName: 'Sold', got: 9000, paid: 4000, gain: 5000, note: null, parts: [{ lotId: 'l1', qty: 0.2, since: '2024-01-05', paid: 4000, got: 9000 }] };
const full: CabinetData = {
  coins: [
    { id: 'bitcoin', ticker: 'BTC', name: 'Bitcoin', qty: 0.5, paid: 10000, paidQty: 0.5, lots: [lot()], price: { usd: 60000, change24h: 2, source: 'CoinGecko', at: T, old: false }, worth: 30000, gain: 20000, gainPct: 200, share: 100 },
    { id: 'usd-coin', ticker: 'USDC', name: 'USDC', qty: 5, paid: null, paidQty: 0, lots: [lot({ id: 'l2', qty: 5, read: true, from: 'Ledger', network: 'ethereum', networkName: 'Ethereum', paid: null, note: null })], price: null, worth: null, gain: null, gainPct: null, share: null },
  ],
  totals: { worth: 30000, unpriced: ['USDC'], paid: 10000, gain: 20000, gainPct: 200, noCost: ['USDC'], day: 588, pricedAt: T, old: false },
  wallets: [{ id: 'w1', name: 'Ledger', network: 'ethereum', networkName: 'Ethereum', address: '0xd8dA…6045', full: false, canRead: true, readAt: T, trouble: null, missed: [], hasApprovals: true }],
  approvals: [{ id: 'a1', token: 'USDC', app: 'Uniswap', spender: '0x1', network: 'Ethereum', wallet: 'Ledger', unlimited: true, allowance: 'All of it', read: true, at: T, gone: null, manage: 'https://etherscan.io/tokenapprovalchecker?search=0x1' }, { id: 'a2', token: 'DAI', app: 'An old game', spender: 'x', network: 'Ethereum', wallet: null, unlimited: true, allowance: 'All of it', read: false, at: T, gone: null, manage: null }],
  alerts: [{ id: 'al1', symbol: 'bitcoin', ticker: 'BTC', direction: 'above', threshold: 75000, now: 60000, rang: null }, { id: 'al2', symbol: 'bitcoin', ticker: 'BTC', direction: 'below', threshold: 50000, now: 60000, rang: { at: T, price: 49000 } }],
  out: [out], next: { room: 'approvals', label: 'One app can move all of a coin. Check it.' }, attribution: 'Data provided by CoinGecko', finance: null,
  activity: [{ id: 'e1', group: 'Coins', text: 'Put in 0.5 BTC', at: T }, { id: 'e2', group: 'Alerts', text: 'BTC is below $50,000.', at: T }],
  checks: [{ walletId: 'w1', name: 'Ledger', network: 'Ethereum', at: T, coins: 11, apps: 11, missed: 0 }],
  networks: [{ id: 'ethereum', name: 'Ethereum', canRead: true }, { id: 'sui', name: 'Sui', canRead: false }], waysOut: [{ id: 'sold', name: 'Sold', settles: true }, { id: 'gave', name: 'Gave away', settles: false }],
};
const empty: CabinetData = { ...full, coins: [], wallets: [], approvals: [], alerts: [], out: [], activity: [], checks: [], next: null, totals: { worth: null, unpriced: [], paid: null, gain: null, gainPct: null, noCost: [], day: null, pricedAt: null, old: false } };

let data: CabinetData; let answers: Record<string, unknown>;
const sent = (action: string) => lensRun.mock.calls.filter(([c]) => c.action === action).map(([c]) => c.input);
beforeEach(() => {
  data = full; saved.length = 0;
  answers = { 'cabinet-refresh': { priced: 1, missing: ['USDC'], walletTrouble: [] }, 'cabinet-history': { days: 30, source: 'CoinGecko', points: [[Date.parse('2026-11-20'), 100], [Date.parse('2026-12-01'), 150], [Date.parse('2026-12-20'), 200]], left: ['USDC'] }, 'cabinet-coin-search': { coins: [{ id: 'solana', ticker: 'SOL', name: 'Solana', usd: 140 }] } };
  lensRun.mockReset(); lensRun.mockImplementation(async ({ action }: { action: string }) => { const a = action === 'cabinet-state' ? data : answers[action]; return a instanceof Error ? { data: { ok: false, error: a.message } } : { data: { ok: true, result: a ?? {} } }; });
});
function Page({ start = 'holdings' as Room }) { const [room, setRoom] = React.useState<Room>(start); return <CoinCabinet room={room} onRoomChange={setRoom} />; }
const open = async (start?: Room) => { render(<Page start={start} />); await screen.findByRole('navigation', { name: 'Cabinet drawers' }); await act(async () => {}); };
const type = (label: RegExp | string, value: string, within_: HTMLElement = document.body) => fireEvent.change(within(within_).getByLabelText(label), { target: { value } });

describe('Coin Cabinet', () => {
  it('shows the worth, says what it leaves out, and refreshes prices on opening', async () => {
    await open();
    expect(screen.getByText('$30,000.00', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/No price for USDC, so it is not counted/)).toBeInTheDocument();
    expect(screen.getByText(/gain leaves out USDC/)).toBeInTheDocument();
    expect(sent('cabinet-refresh')).toHaveLength(1);
    const card = screen.getByRole('article', { name: 'Bitcoin' });
    expect(within(card).getByText(/\+\$20,000.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^USDC, 5 USDC, no price/ }));
    expect(within(screen.getByRole('article', { name: 'USDC' })).getAllByText('Not known')).toHaveLength(3);
    expect(screen.getByRole('form', { name: /Write down a price for USDC/ })).toBeInTheDocument();
  });
  it('offers nothing that buys, sells, swaps, sends or stakes', async () => {
    for (const room of ['holdings', 'chart', 'wallets', 'alerts', 'approvals', 'activity'] as Room[]) {
      const { unmount } = render(<Page start={room} />); await screen.findByRole('navigation', { name: 'Cabinet drawers' }); await act(async () => {});
      for (const b of screen.getAllByRole('button')) expect(b.textContent).not.toMatch(/^(buy|sell|swap|send|stake|trade|bridge|earn)\b/i);
      expect(screen.getByText(/cannot buy, sell, move or hold your coins/)).toBeInTheDocument(); unmount();
    }
  });
  it('puts in a coin found by name, and keeps what was typed when it is refused', async () => {
    data = empty; await open();
    fireEvent.change(screen.getByRole('combobox', { name: 'Coin' }), { target: { value: 'sol' } });
    fireEvent.click(await screen.findByRole('button', { name: /Solana/ }));
    type('How much you have', '3'); type(/What you paid/, '300');
    answers['cabinet-holding-record'] = new Error('That date has not happened.');
    fireEvent.submit(screen.getByRole('form', { name: 'Put in a coin' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('has not happened'); expect(screen.getByLabelText('How much you have')).toHaveValue(3);
    answers['cabinet-holding-record'] = { holding: { symbol: 'solana', ticker: 'SOL', qty: 3 } }; data = full;
    fireEvent.submit(screen.getByRole('form', { name: 'Put in a coin' }));
    expect(await screen.findByText('3 SOL is in the cabinet.')).toBeInTheDocument();
    expect(sent('cabinet-holding-record')[1]).toMatchObject({ symbol: 'solana', name: 'Solana', qty: '3', paid: '300' });
  });
  it('still takes a ticker when the coin list cannot be reached', async () => {
    data = empty; answers['cabinet-coin-search'] = new Error('no'); await open();
    fireEvent.change(screen.getByRole('combobox', { name: 'Coin' }), { target: { value: 'btc' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Use it' })); expect(screen.getByText('BTC', { selector: 'span' })).toBeInTheDocument();
  });
  it('records coins that left, changes a record and removes one after asking', async () => {
    answers['cabinet-out-record'] = { out: { ...out, gain: -20 } }; await open();
    fireEvent.click(screen.getByRole('button', { name: 'Some left' })); const form = screen.getByRole('form', { name: /that left/ });
    type(/How much, up to 0.5/, '0.1', form); type(/What you got/, '10', form); fireEvent.submit(form);
    expect(await screen.findByText(/Loss of \$20.00/)).toBeInTheDocument(); expect(sent('cabinet-out-record')[0]).toMatchObject({ symbol: 'bitcoin', why: 'sold', qty: '0.1', got: '10' });
    fireEvent.click(screen.getByRole('button', { name: 'Change 0.5 BTC' })); const edit = screen.getByRole('form', { name: 'Change 0.5 BTC' }); type('Amount', '0.4', edit); fireEvent.submit(edit);
    await waitFor(() => expect(sent('cabinet-holding-update')[0]).toMatchObject({ id: 'l1', qty: '0.4', paid: '10000' })); await screen.findByText('Saved.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the record of 0.5 BTC' })); expect(sent('cabinet-holding-delete')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove the record of 0.5 BTC' })); await waitFor(() => expect(sent('cabinet-holding-delete')).toHaveLength(1));
  });
  it('sends the worth to Finance and updates prices when asked', async () => {
    answers['cabinet-finance-handoff'] = { balance: 30000, updated: false }; await open();
    fireEvent.click(screen.getByRole('button', { name: 'Show it in Finance' })); expect(await screen.findByText(/Finance now shows \$30,000.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update now' })); expect(await screen.findByText('No price for USDC.')).toBeInTheDocument();
  });
  it('reads the chart with the arrow keys, and says when there is no history', async () => {
    await open('chart'); const line = await screen.findByRole('slider', { name: 'Bitcoin price' });
    expect(screen.getByText('+100%')).toBeInTheDocument(); fireEvent.keyDown(line, { key: 'ArrowLeft' }); expect(line).toHaveAttribute('aria-valuetext', expect.stringContaining('$150.00'));
    answers['cabinet-history'] = new Error('CoinGecko did not give a price history.'); fireEvent.click(screen.getByRole('button', { name: 'Year' }));
    expect(await screen.findByText(/did not give a price history/)).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sent('cabinet-history').filter((i) => (i as { days: number }).days === 365)).toHaveLength(2));
  });
  it('names the coins still being read, and asks for them again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers['cabinet-history'] = { days: 30, source: 'CoinGecko', points: [[1, 100], [2, 200]], left: [], waiting: ['SOL'] }; await open(); expect((await screen.findAllByText('Still reading SOL.')).length).toBeGreaterThan(0);
    const n = sent('cabinet-history').length; answers['cabinet-history'] = { days: 30, source: 'CoinGecko', points: [[1, 100], [2, 200]], left: [], waiting: [] };
    await act(async () => { await vi.advanceTimersByTimeAsync(20500); }); expect(sent('cabinet-history').length).toBeGreaterThan(n); expect(screen.queryByText('Still reading SOL.')).toBeNull(); vi.useRealTimers();
  });
  it('adds a wallet and reads it, and keeps it when the network does not answer', async () => {
    answers['cabinet-wallet-record'] = { wallet: { ...full.wallets[0], name: 'Savings' } }; answers['cabinet-wallet-sync'] = new Error('Ethereum could not be read.'); await open('wallets');
    type('Public address', '0xabc'); fireEvent.submit(screen.getByRole('form', { name: 'Add a wallet' }));
    expect(await screen.findByText('Savings added. Ethereum could not be read.')).toBeInTheDocument();
    answers['cabinet-wallet-sync'] = { coins: [{ ticker: 'ETH', qty: 2 }], missed: ['DAI'] }; fireEvent.click(screen.getByRole('button', { name: 'Read Ledger' })); expect(await screen.findByText('Found 2 ETH. No answer for DAI.')).toBeInTheDocument();
    answers['cabinet-wallet-update'] = { wallet: { ...full.wallets[0], address: '0xd8dA6BF2full' } }; fireEvent.click(screen.getByRole('button', { name: 'Show the full address of Ledger' })); expect(await screen.findByText('0xd8dA6BF2full')).toBeInTheDocument();
    expect(screen.getByText(/never needs your 12 or 24 words/)).toBeInTheDocument();
  });
  it('sets an alert, shows how far it is, and shows the ones that rang', async () => {
    answers['cabinet-alert-create'] = { alert: { ...full.alerts[0], threshold: 70000 } }; await open('alerts');
    expect(screen.getByText('$60,000.00 now, 25% to go')).toBeInTheDocument(); expect(screen.getByText('BTC went below $50,000.00')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Coin' }), { target: { value: 'sol' } }); fireEvent.click(await screen.findByRole('button', { name: /Solana/ })); type(/This price/, '70000');
    fireEvent.submit(screen.getByRole('form', { name: 'Set an alert' })); expect(await screen.findByText('Watching for BTC above $70,000.00.')).toBeInTheDocument(); expect(sent('cabinet-alert-create')[0]).toMatchObject({ symbol: 'solana', direction: 'above', threshold: '70000' });
  });
  it('checks approvals, links to where one is taken away, and marks one by hand', async () => {
    answers['cabinet-approvals-check'] = { found: 1, gone: 2, troubles: ['Base could not be read.'] }; await open('approvals');
    expect(screen.getByText('Uniswap can move all your USDC')).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Take it away' })).toHaveAttribute('href', full.approvals[0].manage);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' })); expect(await screen.findByText('Found 1 approval. 2 since taken away. Base could not be read.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I took it away' })); await waitFor(() => expect(sent('cabinet-approval-revoke-record')).toEqual([{ id: 'a2' }]));
  });
  it('adds up a year of gains and saves them, one line for each cost', async () => {
    await open('activity'); expect(screen.getByText('+$5,000.00', { selector: 'p' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save 2026 as a spreadsheet' })); expect(saved[0].name).toBe('crypto-gains-2026.csv');
    expect(gainRows([out])[1]).toEqual(['2026-06-01', 'Sold', 'BTC', 0.2, '2024-01-05', 'Over a year', 9000, 4000, 5000]);
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'Alerts' } }); expect(screen.queryByText('Put in 0.5 BTC')).toBeNull();
  });
  it('reads a spreadsheet with its own column names, and saves one', async () => {
    answers['cabinet-import'] = { added: 1, repeated: 0, rejected: [{ row: 3, reason: 'It does not say which coin.' }] }; await open();
    const file = new File([''], 'mine.csv', { type: 'text/csv' }); file.text = async () => 'Ticker,Quantity,Cost Basis\nBTC,"1,000",$500\n,2,\n';
    fireEvent.change(screen.getByLabelText('Add from a spreadsheet'), { target: { files: [file] } });
    expect(await screen.findByText(/1 record added\. 1 left out\. Row 3/)).toBeInTheDocument(); expect((sent('cabinet-import')[0] as { rows: unknown[] }).rows[0]).toMatchObject({ coin: 'BTC', qty: '1000', paid: '500' });
    fireEvent.click(screen.getByRole('button', { name: 'Save as a spreadsheet' })); expect(saved[0].rows).toHaveLength(3);
  });
  it('tells a thousands comma from a decimal one', () => { expect(['1,234.50', '$1,234', '1,20', '0,125', '2,000,000', '0.5'].map(plain)).toEqual(['1234.50', '1234', '1.20', '0.125', '2000000', '0.5']); });
  it('says so when the cabinet will not open, and tries again', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'Offline.' } }); render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' })); expect(await screen.findByRole('navigation', { name: 'Cabinet drawers' })).toBeInTheDocument();
  });
});

describe('crypto times', () => {
  it('names the time zone on a price time', async () => {
    const { moment } = await import('@/components/crypto/cabinet/kit');
    expect(moment('2027-01-01T12:05:00Z')).toMatch(/(UTC|GMT|[A-Z]{2,5}T)/);
  });
});
