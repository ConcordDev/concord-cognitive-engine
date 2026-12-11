// The Write room's song-sections strip against a server that never answers:
// it gives up after SECTIONS_TIMEOUT_MS with an error and Retry, instead of
// "Loading sections…" for the client's two-minute limit.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

let hang = true;
const seen: Array<AbortSignal | undefined> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn((spec: unknown) => {
    const signal = typeof spec === 'object' && spec ? (spec as { signal?: AbortSignal }).signal : undefined;
    seen.push(signal);
    if (!hang) return Promise.resolve({ data: { ok: true, result: { markers: [{ id: 'm1', projectId: 'p1', name: 'Hook', timeBeats: 0, colour: '#fff', kind: 'section' }] }, error: null } });
    // Like axios: a cancelled call resolves through lensRun's catch as ok:false.
    return new Promise((resolve) => signal?.addEventListener('abort', () => resolve({ data: { ok: false, result: null, error: 'canceled' } })));
  }),
}));
vi.mock('@/components/common/Toasts', () => ({ showToast: () => {} }));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ getBeat: () => 0, seek: () => {} }) }));
vi.mock('@/lib/daw/collab-log', () => ({ logStudioCollabEdit: () => {} }));

import { SongSections, SECTIONS_TIMEOUT_MS } from '@/components/studio/booth/SongSections';
import { studio } from '@/components/studio/booth/boothApi';

beforeEach(() => { hang = true; seen.length = 0; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('song sections when the server stalls', () => {
  it('shows an error with Retry after the time limit, and Retry loads the sections', async () => {
    render(<SongSections projectId="p1" beatsPerBar={4} onLoop={() => {}} />);
    expect(screen.getByText('Loading sections…')).toBeTruthy();
    expect(seen[0]).toBeInstanceOf(AbortSignal);
    await act(async () => { await vi.advanceTimersByTimeAsync(SECTIONS_TIMEOUT_MS - 1); });
    expect(screen.getByText('Loading sections…')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.queryByText('Loading sections…')).toBeNull();
    expect(screen.getByText(/taking too long to answer/)).toBeTruthy();
    hang = false;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('button', { name: /Jump to Hook/ })).toBeTruthy();
    expect(screen.queryByText(/taking too long/)).toBeNull();
  });

  it('leaves calls without a time limit as they were', async () => {
    hang = false;
    const r = await studio('markers-list', { projectId: 'p1' });
    expect(r.ok).toBe(true);
    expect(seen[0]).toBeUndefined();
  });
});
