// §6-flagged fixer-authored gate for FIX-ux-suite-014 (B6).
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({
    data: {
      ok: true,
      result: {
        items: [{ id: 1, full_name: 'a/b', html_url: 'https://github.com/a/b', stargazers_count: 3, forks_count: 1 }],
        stale: true,
        fetchedAt: 1_766_000_000_000,
        retryAt: 1_766_000_300_000,
      },
    },
  })),
}));

import { UxRepos } from '@/components/ux-suite/UxRepos';

describe('FIX-ux-suite-014 cached notice states the retry time', () => {
  it('shows retry after the retryAt time', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UxRepos />
      </QueryClientProvider>,
    );
    const notice = await screen.findByText(/rate-limited/i);
    expect(notice.textContent).toMatch(/retry after/i);
    expect(notice.textContent).toMatch(/\d{1,2}:\d{2}/);
  });
});
