// FIX-services-003: Escape closes the service editor.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, isError: false, error: null, refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));

import { ServicesDeskPanel } from '@/components/services/ServicesDeskPanel';
import { KeyboardProvider } from '@/lib/keyboard';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: {} } });
});

describe('services editor escape', () => {
  it('Escape dismisses the New service editor', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><KeyboardProvider><ServicesDeskPanel /></KeyboardProvider></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Appointments/ }));
    const opener = await screen.findByRole('button', { name: /New/ });
    fireEvent.click(opener);
    expect(await screen.findByRole('heading', { name: /^New / })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: /^New / })).toBeNull();
  });
});
