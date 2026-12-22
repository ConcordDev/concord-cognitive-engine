/**
 * Literary — honest empty library (build step 3, S2).
 *
 * The corpus is filled by an admin-triggered Gutenberg ingest. Until then every
 * view says so once, the search box is not offered, the data-tier chip does not
 * claim "Real", and a failed stats read is an error with its reason — never "0".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen, act, renderHook } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], total: 0, isLoading: false, isError: false, create: vi.fn(), update: vi.fn(), remove: vi.fn(), refetch: vi.fn() }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/atlas/GraphView', () => ({ GraphView: () => React.createElement('div') }));

import LiteraryLensPage from '@/app/lenses/literary/page';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useDepthBadge, setDepthBadgeRuntimeOverride } from '@/hooks/useDepthBadge';
import { badgeOverrideFor } from '@/components/literary/useCorpusStats';

const reply = (result: Record<string, unknown>) => Promise.resolve({ data: { ok: true, result } });
const EMPTY = /The library is being filled/;

function mockStats(stats: () => Promise<unknown>, extra?: (verb: string, input: unknown) => Promise<unknown> | undefined) {
  lensRun.mockImplementation((_d: string, verb: string, input: unknown) => {
    if (verb === 'stats') return stats();
    return extra?.(verb, input) ?? reply({ ok: true, nodes: [], edges: [], crystals: [], results: [], count: 0, semantic: false });
  });
}
const view = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { lensRun.mockReset(); setDepthBadgeRuntimeOverride('literary', null); });

describe('literary — empty library', () => {
  it('stats 0: every tab shows the one empty state and no search box is offered', async () => {
    mockStats(() => reply({ ok: true, sources: 0, chunks: 0, embedded: 0 }));
    render(<LiteraryLensPage />);
    await waitFor(() => expect(screen.getAllByText(EMPTY).length).toBeGreaterThan(0));
    expect(screen.queryByLabelText('Literary search query')).toBeNull();
    expect(screen.queryByText(/0 works/)).toBeNull();
    for (const tab of [/^Crystals/, /^Annotations/, /^Lattice/]) {
      view(tab);
      expect(screen.getAllByText(EMPTY).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.queryByText(/Search a passage/)).toBeNull();
  });

  it('stats failure: shows the reason, never a zero count, and Retry reloads', async () => {
    let n = 0;
    mockStats(() => (n++ === 0 ? Promise.reject(new Error('db_locked')) : reply({ ok: true, sources: 2, chunks: 9, embedded: 0 })));
    render(<LiteraryLensPage />);
    await waitFor(() => expect(screen.getAllByText(/couldn.t be loaded \(db_locked\)/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/0 works/)).toBeNull();
    expect(screen.queryByLabelText('Literary search query')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
    await waitFor(() => expect(screen.getByLabelText('Literary search query')).toBeTruthy());
  });

  it('stats ok:false and missing result are errors with a reason', async () => {
    mockStats(() => reply({ ok: false, reason: 'no_db' }));
    const a = render(<LiteraryLensPage />);
    await waitFor(() => expect(screen.getAllByText(/\(no_db\)/).length).toBeGreaterThan(0));
    a.unmount();
    mockStats(() => Promise.resolve({ data: { ok: false, error: 'boom' } }));
    const b = render(<LiteraryLensPage />);
    await waitFor(() => expect(screen.getAllByText(/\(boom\)/).length).toBeGreaterThan(0));
    b.unmount();
    mockStats(() => Promise.resolve({ data: { ok: true } }));
    render(<LiteraryLensPage />);
    await waitFor(() => expect(screen.getAllByText(/\(no_response\)/).length).toBeGreaterThan(0));
  });

  it('stats > 0: normal tools; a no-match search says No passages match "<q>"', async () => {
    mockStats(() => reply({ ok: true, sources: 3, chunks: 40, embedded: 40 }));
    render(<LiteraryLensPage />);
    const input = await screen.findByLabelText('Literary search query');
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.getByText(/3 works/)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'zzqx' } });
    fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
    await waitFor(() => expect(screen.getByText(/No passages match/)).toBeTruthy());
    expect(screen.getByText(/zzqx/)).toBeTruthy();
    view(/^Crystals/);
    expect(screen.queryByText(EMPTY)).toBeNull();
  });

  it('badge: "Real" while loading/populated, "Library empty" when empty, unavailable on error, cleared on unmount', async () => {
    const chip = () => <DepthBadge lensId="literary" size="sm" inToolbar />;
    mockStats(() => reply({ ok: true, sources: 0, chunks: 0, embedded: 0 }));
    const { unmount } = render(<><LiteraryLensPage />{chip()}</>);
    await waitFor(() => expect(screen.getAllByText('Library empty').length).toBeGreaterThan(0));
    expect(screen.queryByText('Real')).toBeNull();
    unmount();
    const after = renderHook(() => useDepthBadge('literary')).result.current;
    expect(after?.label).toBe('Real');
  });

  it('badge override helper and store are contained', () => {
    expect(badgeOverrideFor({ status: 'ready' })).toBeNull();
    expect(badgeOverrideFor({ status: 'loading' })).toBeNull();
    expect(badgeOverrideFor({ status: 'error' })?.label).toBe('Library unavailable');
    const other = renderHook(() => useDepthBadge('paper'));
    const lit = renderHook(() => useDepthBadge('literary'));
    act(() => setDepthBadgeRuntimeOverride('literary', { label: 'X', caption: 'y' }));
    expect(lit.result.current?.label).toBe('X');
    expect(other.result.current?.label).toBe('Live');
    act(() => setDepthBadgeRuntimeOverride('literary', { label: 'X', caption: 'y' })); // idempotent
    act(() => setDepthBadgeRuntimeOverride('literary', null));
    act(() => setDepthBadgeRuntimeOverride('literary', null));
    expect(lit.result.current?.label).toBe('Real');
  });
});
