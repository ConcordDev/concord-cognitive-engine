import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({ failBoard: false, empty: false, calls: [] as any[] }));

const board = {
  viewer: { signedIn: true },
  counts: {
    assets: 2, openVulns: 3,
    openVulnsBySeverity: { critical: 1, high: 1, medium: 1, low: 0, unknown: 0 },
    openKev: 1, incidents: 2, openIncidents: 2,
    incidentsByPhase: { investigating: 1, contained: 1 },
    patrols: 1, checkpointsClocked: 1, checkpointsTotal: 3,
    cameras: 1, camerasOnlineRecorded: 0, badgeEvents: 3, anomalies: 1,
    events: 3, rules: 1, rulesEnabled: 1, evidence: 1,
  },
  incidents: [{
    id: 'inc1', title: 'Gate anomaly TEST', severity: 'P2', assignee: 'Ana TEST',
    origin: 'manual', phase: 'investigating', state: 'investigating',
    playbookStage: 'Investigate', playbookId: 'physical',
    playbookSteps: [
      { idx: 0, text: 'Secure the area', done: true, doneAt: '2026-12-24T01:00:00Z' },
      { idx: 1, text: 'Review badge records', done: false },
    ],
    timeline: [{ at: '2026-12-24T01:00:00Z', action: 'phase:investigating', detail: '' }],
    createdAt: '2026-12-24T00:30:00Z', notes: '',
  }],
  assets: [{ id: 'a1', name: 'Gate server TEST', type: 'server', vendor: 'Acme', version: '1.2', critical: true, openVulnCount: 1 }],
  vulns: [{
    id: 'v1', title: 'Acme RCE TEST', cveId: 'CVE-2026-0001', cvss: 9.8,
    severity: 'critical', status: 'open', kev: true, affectedAssetIds: ['a1'], notes: '',
  }],
  patrols: [], evidence: [],
  cameras: [{ id: 'c1', name: 'Gate TEST', zone: 'Yard TEST', kind: 'outdoor', streamUrl: null, status: 'offline', motionDetection: false }],
  badgeEvents: [], anomalies: [], events: [], rules: [],
  log: [{ at: '2026-12-24T01:00:00Z', source: 'incident', label: 'Gate anomaly TEST — state changed to investigating' }],
  logTotal: 1,
  needsPerson: Array.from({ length: 7 }, (_, i) => ({
    kind: i === 0 ? 'incident' : 'vulnerability',
    label: i === 0 ? 'Gate anomaly TEST' : `Need ${i} TEST`,
    detail: i === 0 ? 'P2 · investigating · Ana TEST' : 'critical · open',
  })),
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: any) => {
    h.calls.push(spec);
    if (spec.action === 'nightwatch-board' && h.failBoard) {
      return { data: { ok: false, error: 'watch store offline' } };
    }
    if (spec.action === 'nightwatch-board' && h.empty) return { data: { ok: true, result: { ...board, counts: {}, needs: [], incidents: [], assets: [], cameras: [] } } };
    if (spec.action === 'nightwatch-board') return { data: { ok: true, result: board } };
    if (spec.action === 'playbook-list') {
      return { data: { ok: true, result: { playbooks: [{ id: 'physical', name: 'Physical security', stepCount: 2 }] } } };
    }
    return { data: { ok: true, result: {} } };
  }),
}));

import NightWatchDesk from '@/components/security/NightWatchDesk';

beforeEach(() => {
  h.failBoard = false;
  h.empty = false;
  h.calls = [];
});

describe('Security Night Watch Desk', () => {
  it('renders rooms once, reconciled counts, one incident state, and honest camera tile', async () => {
    render(<NightWatchDesk />);
    expect(await screen.findByText('Tonight at a glance')).toBeInTheDocument();
    for (const room of ['Dashboard', 'Incidents', 'Assets', 'Patrols', 'Surveillance', 'Access', 'Threats']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(screen.getByText(/1 investigating \+ 1 contained = 2/)).toBeInTheDocument();
    expect(screen.getByText(/1 critical \+ 1 high \+ 1 medium \+ 0 low \+ 0 unscored = 3/)).toBeInTheDocument();
    expect(screen.getAllByText(/state: investigating/)).toHaveLength(1);
    expect(screen.queryByText(/phase:/i)).not.toBeInTheDocument();
    expect(screen.getByText(/An entry is written only when an event is confirmed/)).toBeInTheDocument();
    expect(screen.getByText(/\+2 more — search to narrow \(5 of 7 shown\)/)).toBeInTheDocument();
    expect(screen.getByText('No stream source on file — not a feed')).toBeInTheDocument();
    expect(screen.queryByText(/Tue 14 May|J\. Ellis|18 open incidents|248 assets/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search needs a person'), { target: { value: 'Need 6' } });
    expect(await screen.findByText('Need 6 TEST')).toBeInTheDocument();
    expect(screen.queryByText(/\+2 more/)).not.toBeInTheDocument();
  });

  it('Continue playbook confirms exactly the next incomplete step through security dispatch', async () => {
    render(<NightWatchDesk />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue playbook' }));
    await waitFor(() => expect(h.calls.some((c) => c.action === 'incident-advance')).toBe(true));
    expect(h.calls.find((c) => c.action === 'incident-advance')).toMatchObject({
      domain: 'security', action: 'incident-advance', inlineError: true,
      input: { incidentId: 'inc1', completeStep: 1 },
    });
    expect(await screen.findByText(/Step confirmed and written to the log: Review badge records/)).toBeInTheDocument();
  });

  it('deleting an asset asks on the desk first; Keep leaves it, Delete sends one asset-delete', async () => {
    render(<NightWatchDesk />);
    fireEvent.click(await screen.findByRole('button', { name: 'Assets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete asset Gate server TEST' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete asset Gate server TEST?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(h.calls.some((c) => c.action === 'asset-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete asset Gate server TEST' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.calls.filter((c) => c.action === 'asset-delete')).toHaveLength(1));
    expect(h.calls.find((c) => c.action === 'asset-delete')).toMatchObject({ input: { id: 'a1' } });
  });

  it('board failure is an alert with a working Retry, not a silent empty desk', async () => {
    h.failBoard = true;
    render(<NightWatchDesk />);
    expect(await screen.findByRole('alert')).toHaveTextContent('watch store offline');
    h.failBoard = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Tonight at a glance')).toBeInTheDocument();
    expect(h.calls.filter((c) => c.action === 'nightwatch-board')).toHaveLength(2);
  });
  it('an empty desk leads with one action instead of a wall of zeros', async () => {
    h.empty = true;
    render(<NightWatchDesk />);
    expect(await screen.findByTestId('nw-start')).toHaveTextContent('Start your watch desk');
    expect(screen.queryByText('Tonight at a glance')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add an asset' }));
  });
});
