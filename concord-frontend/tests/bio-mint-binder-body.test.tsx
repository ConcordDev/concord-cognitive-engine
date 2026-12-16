// Bio mint pin — a minted sequence DTU must carry a readable body.
//
// Failure shape (R2 batch check part 2, 2026-12-03): the mint receipt
// hands back a full DTU id, but the card cannot be found in the
// Binder — a title-and-meta-only DTU shelves as a hidden "short
// note" (records), outside the Binder's default shelves, so even an
// exact-ID search misses it. Cornered live 2026-12-04: probe mint
// dtu_6ae383bc8ace2c9b9c35 → records, default browse total 0; the
// same mint with body text → knowledge, default browse total 1.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiPost = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: { get: vi.fn(async () => ({ data: {} })), post: (...a: unknown[]) => apiPost(...a) },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })), list: vi.fn(async () => ({ data: { artifacts: [], total: 0 } })) } },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn(), subscribe: vi.fn() }),
  useRecallableAction: () => ({ run: (fn: () => Promise<unknown>) => fn(), state: 'idle' }),
  RecallSlot: () => null,
}));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
  motion: new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { BioActionPanel } from '@/components/bio/BioActionPanel';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

afterEach(() => cleanup());
beforeEach(() => {
  apiPost.mockReset();
  apiPost.mockResolvedValue({ data: { ok: true, result: { dtu: { id: 'dtu_probe123' } } } });
});

describe('Bio mint — DTU carries a Binder-readable body', () => {
  it('mint input includes body and summary stating the sequence', async () => {
    render(<BioActionPanel />);
    await settle();
    fireEvent.change(screen.getByLabelText('Sequence A'), { target: { value: 'ACGTACGTACGTACGT' } });
    const mintBtn = screen.getAllByRole('button').find((b) => /Mint/i.test(b.textContent || ''));
    expect(mintBtn).toBeTruthy();
    await act(async () => { fireEvent.click(mintBtn as HTMLElement); });
    await settle();
    expect(apiPost).toHaveBeenCalled();
    const payload = apiPost.mock.calls[0][1] as { input: { body?: string; summary?: string } };
    expect(payload.input.body).toContain('ACGTACGTACGTACGT');
    expect((payload.input.body || '').length).toBeGreaterThanOrEqual(40);
    expect(payload.input.summary).toBe(payload.input.body);
  });
});
