/**
 * FIX-wallet-008: the Quick Capture title field capped at the platform
 * title limit (200) SILENTLY — a pasted title truncated with no sign
 * anything was cut, while the body field carried a live counter. The
 * title now carries the same live counter ("n / 200").
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/lens-dock', () => ({ useLensTool: () => {} }));
vi.mock('@/store/ui', () => ({
  useUIStore: (sel: (s: { addToast: () => void }) => unknown) => sel({ addToast: () => {} }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], remove: vi.fn(async () => {}) }),
}));
vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { create: vi.fn(async () => ({})) } },
}));

import { QuickCapture } from './QuickCapture';

function renderCapture() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <QuickCapture domain="wallet" />
    </QueryClientProvider>,
  );
}

describe('QuickCapture — title limit is advertised (FIX-wallet-008)', () => {
  it('shows a live title counter that tracks typing', () => {
    renderCapture();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByText('0 / 200')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Title (optional)'), { target: { value: 'Hello' } });
    expect(screen.getByText('5 / 200')).toBeInTheDocument();
  });

  it('the body counter still shows its own limit', () => {
    renderCapture();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByText('0 / 5000')).toBeInTheDocument();
  });
});
