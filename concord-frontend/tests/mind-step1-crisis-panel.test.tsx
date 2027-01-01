// Mind step 1: the hotline panel shows the last-checked date, "then press 1",
// a valid tel: link, and no "Save as a card" button on a hotline.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: { ok: true, result: {
    country: 'US', available: true, lastChecked: '2026-05-16',
    fallback: 'Not in this list? findahelpline.com lists verified lines.',
    hotlines: { veterans: { name: 'Veterans Crisis Line', phone: '988', then: 'then press 1' } },
  } } } })) } },
}));

import { CrisisPanel } from '@/components/mental-health/CrisisPanel';

describe('crisis panel', () => {
  it('shows the date, the press-1 words, a dialable link, and no save-as-DTU', async () => {
    render(<QueryClientProvider client={new QueryClient()}><CrisisPanel /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByText('then press 1')).toBeTruthy());
    expect(screen.getByText(/last checked 2026-05-16/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /988/ }).getAttribute('href')).toBe('tel:988');
    expect(screen.queryByText(/save as dtu/i)).toBeNull();
  });
});
