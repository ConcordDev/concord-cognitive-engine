import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn(async () => ({ data: { items: Array.from({ length: 30 }, (_, i) => ({ id: `e${i}` })) } }));
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...(a as [])) } }));
import { useRecentEvents } from '@/hooks/useRecentEvents';

function Consumer({ n, label }: { n: number; label: string }) {
  const { items } = useRecentEvents<{ id: string }>(n);
  return <p data-testid={label}>{items.length}</p>;
}

describe('one shared poll of /api/events/paginated for the shell', () => {
  it('the bell (20), undo timeline (30) and guide (8) make one request and each sees its own slice', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Consumer n={20} label="bell" /><Consumer n={30} label="undo" /><Consumer n={8} label="guide" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('undo').textContent).toBe('30'));
    expect(screen.getByTestId('bell').textContent).toBe('20');
    expect(screen.getByTestId('guide').textContent).toBe('8');
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/api/events/paginated', { params: { limit: 30 } });
  });
});
