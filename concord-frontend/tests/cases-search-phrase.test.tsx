/**
 * CB-1451 FIX-disputes-002 residual leg — CasesPanel search must match a
 * multi-word case-title phrase. The stored dispute_type is underscored
 * ('not_as_described') while the card displays its label ('Not As
 * Described'); before this fix the raw query was compared against the
 * stored value only, so the phrase with spaces never matched.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRun = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
  api: {
    get: (...args: unknown[]) => apiGet(...args),
    post: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    put: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    patch: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    delete: vi.fn(() => Promise.resolve({ data: { ok: true } })),
  },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: false }) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => ({}) }));
vi.mock('@/lib/lens-state-persistence', () => ({
  useLensStatePersistence: () => ({
    restore: () => ({ view: 'now', selectedMeterId: '' }),
    persist: () => {},
  }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: [], isLoading: false }) }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('@/components/viz', () => ({
  TimelineView: ({ events }: { events: Array<{ label: string }> }) => (
    <div>{events.map((e) => <span key={e.label}>{e.label}</span>)}</div>
  ),
  ChartKit: () => null,
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { CasesPanel } from '@/components/disputes/CasesPanel';

beforeEach(() => { lensRun.mockReset(); apiGet.mockReset(); window.localStorage.clear(); });

describe('disputes-002 residual — title phrase search', () => {
  const disputes = [
    { id: 'd1', dispute_type: 'not_as_described', reporter_id: 'u1', reported_user_id: 'u2', reported_content_id: 'c1', description: 'The lamp arrived broken', evidence: [], status: 'open', resolution: null, opened_at: '2026-11-01T10:00:00Z' },
    { id: 'd2', dispute_type: 'payment', reporter_id: 'u1', reported_user_id: 'u3', reported_content_id: 'c2', description: 'Charged twice for the desk', evidence: [], status: 'open', resolution: null, opened_at: '2026-11-05T10:00:00Z' },
  ];
  function mount() {
    apiGet.mockImplementation((url: string) => {
      if (url === '/api/disputes/my') return Promise.resolve({ data: { disputes } });
      return Promise.resolve({ data: {} });
    });
    lensRun.mockImplementation(() => Promise.resolve({ data: { ok: true, result: {}, error: null } }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CasesPanel />
      </QueryClientProvider>,
    );
  }
  it('the full displayed title phrase matches its case', async () => {
    mount();
    await screen.findByText('Not As Described');
    fireEvent.change(screen.getByLabelText('Search cases'), { target: { value: 'Not As Described' } });
    expect(screen.getByText('d1')).toBeTruthy();
    expect(screen.queryByText('d2')).toBeNull();
  });
  it('a partial title phrase matches too', async () => {
    mount();
    await screen.findByText('Not As Described');
    fireEvent.change(screen.getByLabelText('Search cases'), { target: { value: 'not as' } });
    expect(screen.getByText('d1')).toBeTruthy();
    expect(screen.queryByText('d2')).toBeNull();
  });
  it('the underscored stored form still matches', async () => {
    mount();
    await screen.findByText('Not As Described');
    fireEvent.change(screen.getByLabelText('Search cases'), { target: { value: 'not_as_described' } });
    expect(screen.getByText('d1')).toBeTruthy();
    expect(screen.queryByText('d2')).toBeNull();
  });
  it('description search behaviour is unchanged', async () => {
    mount();
    await screen.findByText('Not As Described');
    fireEvent.change(screen.getByLabelText('Search cases'), { target: { value: 'desk' } });
    expect(screen.queryByText('d1')).toBeNull();
    expect(screen.getByText('d2')).toBeTruthy();
  });
});
