import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string) => ({ data: { ok: true, result: a === 'photo-list' ? { photos: [{ id: 'p1', title: 'Harbour', filename: 'h.jpg' }] } : { presets: [], masks: [] } } })),
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
  api: { get: vi.fn(), post: vi.fn() },
}));
import { EditingPanel, MASK_WORDS } from '@/components/photography/EditingPanel';

describe('Photography develop sliders', () => {
  it('temperature starts at daylight in kelvin, and masks have plain names', async () => {
    render(<EditingPanel />);
    expect(((await screen.findByRole('slider', { name: 'Temperature' })) as HTMLInputElement).value).toBe('6500');
    expect(screen.getByText(/Temperature: 6500 K/)).toBeTruthy();
    expect(MASK_WORDS['linear-gradient']).toBe('Straight fade');
  });
});
