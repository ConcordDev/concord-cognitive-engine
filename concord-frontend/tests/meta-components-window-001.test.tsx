/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-meta-001 — "Components tab crashes the browser tab (renders all
 * 3973 rows unvirtualized)". B6's live walk counted 4,043 components /
 * ~55,469 DOM nodes, each row a framer-motion node whose entrance
 * delay grew with its index. The list is now windowed: a uniform
 * 48px stride, only the slice around the scroll position mounts,
 * spacer divs hold the full scroll height. On the pristine panel all
 * 4,000 fixture rows mount at once and both cases fail.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const COMPONENTS = Array.from({ length: 4000 }, (_, i) => ({
  path: `components/probe/Comp${String(i).padStart(4, '0')}.tsx`,
  directory: 'components/probe',
  lineCount: 10 + i,
  isOrphaned: false,
  exports: [`Comp${i}`],
  usedByLenses: ['meta'],
}));

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(async () => ({ data: { components: COMPONENTS } })) },
}));

import { ComponentsPanel } from '@/components/meta/ComponentsPanel';

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ComponentsPanel />
    </QueryClientProvider>,
  );
}

describe('FIX-meta-001 — the Components list is windowed', () => {
  it('mounts only a small slice of a 4,000-row inventory', async () => {
    const { container } = renderPanel();
    expect(await screen.findByText(/4000 components shown/)).toBeTruthy();
    const rowButtons = container.querySelectorAll('.overflow-y-auto button');
    expect(rowButtons.length).toBeLessThanOrEqual(40);
    expect(screen.getByText('Comp0000')).toBeTruthy();
    expect(screen.queryByText('Comp3999')).toBeNull();
  });

  it('scrolling to the bottom mounts the last rows and unmounts the first', async () => {
    const { container } = renderPanel();
    expect(await screen.findByText(/4000 components shown/)).toBeTruthy();
    const scroller = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    Object.defineProperty(scroller, 'scrollTop', { value: 4000 * 48, configurable: true });
    fireEvent.scroll(scroller);
    expect(await screen.findByText('Comp3999')).toBeTruthy();
    expect(screen.queryByText('Comp0000')).toBeNull();
  });
});
