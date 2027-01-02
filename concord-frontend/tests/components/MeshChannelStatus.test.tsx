import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runDomain = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomain(...args) } },
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { MeshSignal } from '@/components/mesh/MeshSignal';

const layers = ['internet', 'wifi_direct', 'bluetooth', 'lora', 'rf_packet', 'telephone', 'nfc'];

beforeEach(() => {
  runDomain.mockReset();
  runDomain.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'channels') {
      return {
        data: {
          ok: true,
          result: {
            channels: layers.map((layer) => ({
              layer,
              available: false,
              status: 'inactive',
              spec: { name: layer },
            })),
          },
        },
      };
    }
    if (action === 'signalMetrics') return { data: { ok: true, result: { metrics: [], sampledNodes: 0 } } };
    if (action === 'coverage') return { data: { ok: true, result: { hops: 3, estimates: [] } } };
    return { data: { ok: true, result: null } };
  });
});

it('shows seven detected channel states and never presents an inactive transport as active', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><MeshSignal /></QueryClientProvider>);

  await waitFor(() => expect(runDomain).toHaveBeenCalledWith('mesh', 'channels', {}));
  const list = await screen.findByTestId('mesh-channel-states');
  expect(list.querySelectorAll('[data-channel-state]')).toHaveLength(7);
  expect(screen.getAllByText('Inactive')).toHaveLength(7);
  expect(screen.queryByText('Active')).not.toBeInTheDocument();
});
