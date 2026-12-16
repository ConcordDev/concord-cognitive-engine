// FIX-ux-suite-007 pin: a capture in the shared Quick Capture list carries an
// Edit control; saving routes title + content through useLensData's update.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const update = vi.hoisted(() => vi.fn());
const toggle = vi.hoisted(() => ({ fn: null as null | (() => void) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [{ id: 'cap1', title: 'Old title', data: { content: 'old text', source: 'user.capture', tags: ['commonsense'] } }],
    remove: vi.fn(), update,
  }),
}));
vi.mock('@/lib/lens-dock', () => ({ useLensTool: (_name: string, fn: () => void) => { toggle.fn = fn; } }));
vi.mock('@/lib/api/client', () => ({ apiHelpers: { lens: { create: vi.fn(async () => ({ data: { ok: true } })) } } }));
vi.mock('@/store/ui', () => ({ useUIStore: (sel: (s: { addToast: () => void }) => unknown) => sel({ addToast: () => {} }) }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { QuickCapture } from '@/components/common/QuickCapture';

beforeEach(() => { vi.clearAllMocks(); update.mockResolvedValue({}); });

describe('quick capture edit (FIX-ux-suite-007)', () => {
  it('edits a capture through the lens-data update', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={qc}><QuickCapture domain="commonsense" /></QueryClientProvider>);
    toggle.fn?.();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit capture Old title' }));
    fireEvent.change(screen.getByLabelText('Capture title'), { target: { value: 'New title' } });
    fireEvent.change(screen.getByLabelText('Capture text'), { target: { value: 'new text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save capture' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('cap1', {
      title: 'New title',
      data: { content: 'new text', source: 'user.capture', tags: ['commonsense'] },
    }));
  });
});
