import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';
import { wrap, byAction } from './_lens-kit-harness';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { FinanceApp } from '@/components/finance/finance/FinanceApp';

const list = (accounts: unknown[], t = { totalAssets: 0, totalLiabilities: 0, netWorth: 0 }) => ({ ok: true, result: { accounts, ...t } });

describe('Finance', () => {
  beforeEach(() => lensCall.mockReset());

  it('says why when there are no accounts, with a way to add one', async () => {
    lensCall.mockImplementation(byAction({ 'finance.accounts-list': list([]) }));
    wrap(<FinanceApp />);
    const empty = await screen.findByTestId('lens-empty');
    expect(empty.textContent).toMatch(/nothing is synced from a bank/);
  });

  it('shows each account with its balance and the server totals, every number sourced', async () => {
    lensCall.mockImplementation(byAction({ 'finance.accounts-list': list(
      [{ id: 'a1', institution: 'First Bank', name: 'Everyday', kind: 'checking', balance: 1250.5, mask: '4321' }, { id: 'a2', institution: 'Card Co', name: 'Visa', kind: 'credit', balance: -250 }],
      { totalAssets: 1250.5, totalLiabilities: 250, netWorth: 1000.5 }) }));
    wrap(<FinanceApp />);
    expect(await screen.findByText('Everyday')).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByText('$1,250.50')).toBeTruthy();
    expect(within(rows[1]).getByText('-$250.00')).toBeTruthy();
    expect(within(screen.getByTestId('finance-totals')).getByText('$1,000.50')).toBeTruthy();
    expect(screen.queryByText(/no source:/)).toBeNull();
  });

  it("shows the server's own reason when the list is refused", async () => {
    lensCall.mockImplementation(byAction({ 'finance.accounts-list': { ok: false, error: 'STATE unavailable' } }));
    wrap(<FinanceApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/STATE unavailable/);
  });

  it('adds an account with the typed fields, and keeps the form open on a refusal', async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'finance.accounts-list': list([]),
      'finance.accounts-link': (i) => { seen.push(i); return seen.length === 1 ? { ok: false, error: 'institution and name required' } : { ok: true, result: { account: { id: 'a9' } } }; },
    }));
    wrap(<FinanceApp />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Add account' }))[0]);
    const dialog = screen.getByRole('dialog', { name: 'Add an account' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('institution and name required')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Institution/), { target: { value: 'First Bank' } });
    fireEvent.change(within(dialog).getByLabelText(/Account name/), { target: { value: 'Everyday' } });
    fireEvent.change(within(dialog).getByLabelText(/Balance/), { target: { value: '-40.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen[1]).toEqual({ institution: 'First Bank', name: 'Everyday', kind: 'checking', balance: -40.5 });
  });

  it('removes an account by id', async () => {
    lensCall.mockImplementation(byAction({ 'finance.accounts-list': list([{ id: 'a1', institution: 'B', name: 'Everyday', kind: 'checking', balance: 1 }]), 'finance.accounts-unlink': { ok: true, result: { id: 'a1', deleted: true } } }));
    wrap(<FinanceApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Everyday' }));
    await vi.waitFor(() => expect(lensCall).toHaveBeenCalledWith('finance', 'accounts-unlink', { id: 'a1' }));
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/finance/finance/finance.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
