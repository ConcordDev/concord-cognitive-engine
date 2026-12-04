/**
 * FD-F2 frontend half (Pair 3 Draw 6, Review 5, 2026-12-03) — three
 * record types in the federation lens had no delete path: actor keys
 * (no Remove on the row), metric samples (chart-only, no list, no
 * delete), communes (no Delete or Leave on the detail). Each now
 * carries its exit with the fleet's two-step confirm; the founder's
 * commune Delete and a member's Leave are distinct controls.
 * On the pre-cure panels none of these controls exist.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const { lensRunMock } = vi.hoisted(() => ({ lensRunMock: vi.fn() }));

vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { ActorKeysPanel } from '@/components/federation/ActorKeysPanel';
import { MetricsDashboardPanel } from '@/components/federation/MetricsDashboardPanel';
import { CommunesPanel } from '@/components/federation/CommunesPanel';

const ENTRY = { domain: 'peer.example', keyId: 'peer#main-key', algo: 'rsa-sha256', fingerprint: '83:63:83:D8', verified: false, registeredAt: 1, rotatedAt: null, rotationCount: 0, priorFingerprint: null, lastVerifiedAt: null };
const SAMPLE = { id: 'met_1', at: 1764800000000, inbound: 5, outbound: 3, label: 'PR5FD6 Sample' };
const COMMUNE = { id: 7, name: 'PR5FD6 Commune', description: '', visibility: 'public', created_at: 1764800000, member_count: 1 };

let communeDetail: Record<string, unknown> = {};

function route(_domain: string, action: string) {
  switch (action) {
    case 'listActorKeys': return Promise.resolve({ data: { ok: true, result: { entries: [ENTRY], total: 1, verified: 0 } } });
    case 'removeActorKey': return Promise.resolve({ data: { ok: true, result: { deleted: true } } });
    case 'metricsDashboard': return Promise.resolve({ data: { ok: true, result: { series: [SAMPLE], totalInbound: 5, totalOutbound: 3, ratio: 1.67, peerCounts: { allow: 0, block: 0, pending: 0 }, openModeration: 0, relayCount: 0 } } });
    case 'deleteMetric': return Promise.resolve({ data: { ok: true, result: { deleted: true } } });
    case 'commune_list': return Promise.resolve({ data: { ok: true, result: { communes: [COMMUNE] } } });
    case 'commune_status': return Promise.resolve({ data: { ok: true, result: communeDetail } });
    case 'commune_leave': return Promise.resolve({ data: { ok: true, result: { ok: true, left: true } } });
    case 'commune_delete': return Promise.resolve({ data: { ok: true, result: { ok: true, deleted: true } } });
    default: return Promise.resolve({ data: { ok: true, result: {} } });
  }
}

function calls(action: string) {
  return lensRunMock.mock.calls.filter((c) => c[1] === action);
}

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(route);
  communeDetail = { commune: COMMUNE, members: [{ user_id: 'tester', role: 'founder', joined_at: 1 }], memberCount: 1, isMember: true, isFounder: true };
});
afterEach(() => { cleanup(); });

describe('FD-F2 — federation record exits', () => {
  it('actor key: Remove arms first, the confirm calls removeActorKey', async () => {
    render(<ActorKeysPanel />);
    fireEvent.click(await screen.findByLabelText('Remove key for peer.example'));
    expect(calls('removeActorKey')).toHaveLength(0);
    fireEvent.click(await screen.findByLabelText('Confirm remove key for peer.example'));
    await waitFor(() => expect(calls('removeActorKey')).toHaveLength(1));
    expect(calls('removeActorKey')[0][2]).toEqual({ domain: 'peer.example' });
  });

  it('metric sample: the list names the sample and its delete confirms in two steps', async () => {
    render(<MetricsDashboardPanel />);
    expect(await screen.findByText(/PR5FD6 Sample/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Delete metric sample PR5FD6 Sample'));
    expect(calls('deleteMetric')).toHaveLength(0);
    fireEvent.click(await screen.findByLabelText('Confirm delete metric sample'));
    await waitFor(() => expect(calls('deleteMetric')).toHaveLength(1));
    expect(calls('deleteMetric')[0][2]).toEqual({ sampleId: 'met_1' });
  });

  it('commune detail: the founder gets a two-step Delete', async () => {
    render(<CommunesPanel />);
    fireEvent.click(await screen.findByText('PR5FD6 Commune'));
    fireEvent.click(await screen.findByLabelText('Delete commune PR5FD6 Commune'));
    expect(calls('commune_delete')).toHaveLength(0);
    fireEvent.click(await screen.findByLabelText('Confirm delete commune PR5FD6 Commune'));
    await waitFor(() => expect(calls('commune_delete')).toHaveLength(1));
    expect(calls('commune_delete')[0][2]).toEqual({ communeId: 7 });
  });

  it('commune detail: a non-founder member gets Leave', async () => {
    communeDetail = { commune: COMMUNE, members: [{ user_id: 'tester', role: 'member', joined_at: 1 }], memberCount: 1, isMember: true, isFounder: false };
    render(<CommunesPanel />);
    fireEvent.click(await screen.findByText('PR5FD6 Commune'));
    fireEvent.click(await screen.findByRole('button', { name: /Leave commune/ }));
    await waitFor(() => expect(calls('commune_leave')).toHaveLength(1));
    expect(calls('commune_leave')[0][2]).toEqual({ communeId: 7 });
  });
});
