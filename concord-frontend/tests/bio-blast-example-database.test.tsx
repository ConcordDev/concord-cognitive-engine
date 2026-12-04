// Bio BLAST pin — the displayed example database must be the database
// actually searched.
//
// Failure shape (R2 batch check part 2, 2026-12-03): the DATABASE
// FASTA field showed two example subjects, yet the search reported
// DB SIZE 1 and an exact subject1 match returned 0 hits. Cause: the
// example was placeholder text — the field value was empty, so the
// search silently fell back to the user's saved sequences. The cure
// seeds the example as the real initial value.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })), list: vi.fn(async () => ({ data: { artifacts: [], total: 0 } })) } },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>save-as-dtu</button> }));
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

import { MolecularWorkbench } from '@/components/bio/MolecularWorkbench';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

afterEach(() => cleanup());
beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_d: string, action: string) => ({
    data: {
      ok: true,
      result: action === 'blast-search'
        ? { queryLength: 20, databaseSize: 2, hitCount: 1, hits: [{ subjectId: 'subject1', score: 20, bitScore: 26.6, eValue: 1e-5, identity: 100, alignLength: 20, queryRange: [0, 20], subjectRange: [0, 20], coverage: 100 }], topHit: null }
        : {},
    },
  }));
});

describe('Bio BLAST — example database is real', () => {
  it('searching without touching the database field sends both example subjects', async () => {
    render(<MolecularWorkbench />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /BLAST/i })); });
    await settle();
    const dbField = screen.getByLabelText('BLAST database FASTA') as HTMLTextAreaElement;
    expect(dbField.value).toContain('>subject1');
    expect(dbField.value).toContain('>subject2');
    fireEvent.change(screen.getByLabelText('BLAST query sequence'), { target: { value: 'ATGCGTACGTAGCTAGCTAC' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Search homology/i })); });
    await settle();
    const blastCall = lensRunMock.mock.calls.find((c) => c[1] === 'blast-search');
    expect(blastCall).toBeTruthy();
    const input = blastCall?.[2] as { database?: Array<{ id: string; sequence: string }> };
    expect(input.database).toHaveLength(2);
    expect(input.database?.map((d) => d.id)).toEqual(['subject1', 'subject2']);
  });
});
