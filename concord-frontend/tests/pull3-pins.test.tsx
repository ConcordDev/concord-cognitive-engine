// Pull-3 FE pins (CB-1451 REOPENED slice, B7):
//  - FIX-finance-005: SnapshotModal refuses in words — a negative field names
//    itself and an all-empty form says so, with Record disabled in both cases
//    (the pristine modal enabled Record and let the server silently clamp).
//  - FIX-foundry-001: FoundryCanvas's 3-pane grid collapses to one column
//    under md (source pin — the canvas needs a live drag/drop rig to render;
//    the pristine source carries the fixed 16rem/1fr/18rem tracks at 390px).
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SnapshotModal } from '@/components/finance/SnapshotModal';

vi.mock('@/lib/api/client', () => ({ lensRun: () => Promise.resolve({ data: { ok: true, result: { ok: true } } }) }));
vi.mock('@/hooks/useMacroDispatchFeedback', () => ({
  useMacroDispatchFeedback: () => ({ status: 'idle', error: null, dispatch: vi.fn(async () => ({})) }),
}));
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('FIX-finance-005 — SnapshotModal validation', () => {
  it('refuses empty and negative input in words, with Record disabled', async () => {
    render(<SnapshotModal onClose={() => {}} onRecorded={() => {}} />);
    const record = await screen.findByRole('button', { name: /Record snapshot/ });
    expect(screen.getByText('Enter at least one value to record a snapshot.')).toBeTruthy();
    expect((record as HTMLButtonElement).disabled).toBe(true);
    const cash = document.querySelectorAll('input')[0];
    fireEvent.change(cash, { target: { value: '-5' } });
    expect(screen.getByText("Cash can't be negative.")).toBeTruthy();
    expect((record as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(cash, { target: { value: '100' } });
    expect(screen.queryByText("Cash can't be negative.")).toBeNull();
    expect(screen.queryByText('Enter at least one value to record a snapshot.')).toBeNull();
    expect((record as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('FIX-foundry-001 — canvas grid collapses under md', () => {
  it('carries the responsive single-column class, not the fixed 3-track grid', () => {
    const src = readFileSync(resolve(process.cwd(), 'components/foundry/FoundryCanvas.tsx'), 'utf8');
    expect(src).toContain('grid-cols-1');
    expect(src).toContain('md:grid-cols-[16rem_1fr_18rem]');
    expect(src).not.toContain('grid flex-1 grid-cols-[16rem_1fr_18rem] overflow-hidden');
  });
});
