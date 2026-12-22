// The browser walk set an engagement to "on hold" and its edit form reopened on
// "active": the dropdown had an onChange but no value.
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const eng = { id: 'e1', name: 'Site refresh', client: 'Acme', rate: 100, budgetHours: 0, status: 'on_hold', timeEntries: [], loggedHours: 0, billed: 0, unbilled: 0, invoiced: 0, utilizationPct: 0 };
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, action: string) => ({
    data: { ok: true, result: action === 'engagement-list' ? { engagements: [eng] } : {} },
  })),
}));

import { EngagementTracker } from '@/components/consulting/EngagementTracker';

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('consulting dropdowns show the value they hold', () => {
  it('the engagement edit form opens on the saved status', async () => {
    wrap(<EngagementTracker />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Site refresh' }));
    expect(screen.getByLabelText<HTMLSelectElement>('Engagement status').value).toBe('on_hold');
  });

  it('no consulting dropdown listens for changes without showing its value', async () => {
    const files = import.meta.glob('../components/consulting/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(files).length).toBeGreaterThan(5);
    for (const [file, src] of Object.entries(files)) {
      for (const tag of src.match(/<select[^\n]*/g) ?? []) {
        if (tag.includes('onChange')) expect(tag, file).toMatch(/\bvalue=/);
      }
    }
  });
});
