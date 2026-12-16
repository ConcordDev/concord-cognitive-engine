/**
 * CL-F6 (frontend half) — the classroom Library search hung in
 * silence (Review 5, Pair 3 Draw 5, 2026-12-03): against a stalled
 * Open Library upstream the Search button spun disabled for ~16
 * minutes with no results, no error and no timeout, and even a
 * settled failure rendered nothing — the mutation had no onError
 * and its onSuccess turned a refused envelope into an empty grid.
 *
 * The server half (every ol-* fetch now carries an AbortSignal and
 * settles as the named "openlibrary unreachable" refusal) is pinned
 * in server/tests/classroom-ol-timeout-clf6.test.js. These pins hold
 * the surface half: a refused envelope AND a thrown request both
 * render the failure by name in a role=alert, the button re-enables
 * so the search can be retried, and the happy path still renders
 * results. On the pre-cure component the first two tests fail —
 * nothing renders.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runDomain = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: {
    post: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomain(...args) } },
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('@/components/panel-polish', () => ({
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));
vi.mock('framer-motion', () => ({
  motion: { div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement>) => <div {...rest}>{children}</div> },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { OpenLibrarySearch } from '@/components/classroom/OpenLibrarySearch';

function renderSearch() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OpenLibrarySearch />
    </QueryClientProvider>,
  );
}

async function submitQuery(text: string) {
  const input = screen.getByPlaceholderText(/Title, author, ISBN/);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
}

describe('CL-F6 — Library search failure surfaces by name', () => {
  beforeEach(() => { runDomain.mockReset(); });

  it('a refused envelope renders its error and re-enables the search', async () => {
    runDomain.mockResolvedValue({ data: { ok: false, error: 'openlibrary unreachable: The operation was aborted' } });
    renderSearch();
    await submitQuery('clean code');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('openlibrary unreachable');
    const btn = screen.getByRole('button', { name: /^Search$/ }) as HTMLButtonElement;
    await waitFor(() => expect(btn.disabled).toBe(false));
  });

  it('a thrown request renders the failure instead of hanging in silence', async () => {
    runDomain.mockRejectedValue(new Error('Network Error'));
    renderSearch();
    await submitQuery('clean code');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Network Error');
  });

  it('the happy path still renders results and no alert', async () => {
    runDomain.mockResolvedValue({
      data: {
        ok: true,
        result: {
          ok: true,
          result: {
            works: [{ workId: 'OL1W', title: 'Clean Code', authors: ['Robert C. Martin'], firstPublishYear: 2008, editionCount: 12 }],
          },
        },
      },
    });
    renderSearch();
    await submitQuery('clean code');
    expect(await screen.findByText('Clean Code')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
