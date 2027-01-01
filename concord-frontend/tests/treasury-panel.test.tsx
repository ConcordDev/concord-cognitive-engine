import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const m = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiHelpers: { economy: { adminTreasury: m.get } } }));
import { TreasuryPanel } from '@/components/admin/TreasuryPanel';

const DATA = {
  ok: true, totalBalance: 200, treasury: 100, operating: 60, payroll: 40, platformBalance: 12,
  allocation: { basis: 'b', policyVersion: 'v', stages: [{ id: 'first', treasury: 0.6, operating: 0.3, payroll: 0.1 }] },
  revenueHistory: [{ date: '2026-12-01', totalFees: 5, reserves: 3, operating: 1, payroll: 1, txCount: 2 }],
  feeCollectionRate: 4, recentFees: 5, priorFees: 4, totalDistributed: 5, distributionCount: 1,
};
const show = () => render(<QueryClientProvider client={new QueryClient()}><TreasuryPanel /></QueryClientProvider>);
beforeEach(() => { m.get.mockReset(); });

describe('TreasuryPanel', () => {
  it('shows the server balances and the stages the server sent', async () => {
    m.get.mockResolvedValue({ data: DATA });
    const { container } = show();
    expect(await screen.findByText(/first 60\/30\/10/)).toBeInTheDocument();
    expect(container.textContent).toContain('$200');
    expect(container.textContent).toContain('$12');
  });
  it('shows the fraud reserve and the tax money apart from the staged split', async () => {
    m.get.mockResolvedValue({ data: {
      ...DATA, totalBalance: 200, treasury: 65, operating: 32.5, payroll: 32.5, fraudReserve: 20, tax: 50,
      allocation: { ...DATA.allocation, setAside: { fraudReserve: 0.1, tax: 0.25 } },
    } });
    show();
    expect(await screen.findByText(/First 10% goes to the fraud reserve and 25% is held for tax/)).toBeInTheDocument();
    expect(screen.getByText('Fraud reserve').parentElement!.textContent).toMatch(/\$20.*10/);
    expect(screen.getByText('Held for tax').parentElement!.textContent).toMatch(/\$50.*25/);
  });
  it('says so when it cannot load, instead of showing zeros', async () => {
    m.get.mockImplementation(async () => { throw new Error('no access'); });
    show();
    await waitFor(() => expect(screen.getByText(/no access/)).toBeInTheDocument());
    expect(screen.queryByText(/Total treasury/)).toBeNull();
  });
});
