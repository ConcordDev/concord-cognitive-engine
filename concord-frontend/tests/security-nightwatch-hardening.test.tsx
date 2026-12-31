import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const board = {
  viewer: { signedIn: true },
  counts: {
    assets: 0, openVulns: 0, openVulnsBySeverity: {}, openKev: 0,
    incidents: 0, openIncidents: 0, incidentsByPhase: {}, patrols: 0,
    checkpointsClocked: 0, checkpointsTotal: 0, cameras: 0,
    camerasOnlineRecorded: 0, badgeEvents: 0, anomalies: 0, events: 0,
    rules: 0, rulesEnabled: 0, evidence: 0,
  },
  incidents: [], assets: [], vulns: [], patrols: [], evidence: [],
  cameras: [], badgeEvents: [], anomalies: [], events: [], rules: [],
  log: [], logTotal: 0, needsPerson: [],
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: any) => {
    if (spec.action === 'nightwatch-board') return { data: { ok: true, result: board } };
    if (spec.action === 'playbook-list') return { data: { ok: true, result: { playbooks: [] } } };
    return { data: { ok: false, error: 'auth_required' } };
  }),
}));

import NightWatchDesk from '@/components/security/NightWatchDesk';

describe('Security Night Watch hardening (frontend)', () => {
  it('opens the earlier tools in the Console and humanises raw refusal codes', async () => {
    render(<NightWatchDesk />);
    fireEvent.click(await screen.findByRole('button', { name: 'Console' }));
    for (const tool of ['Events and rules', 'Self-assessment', 'Weak spots to fix', 'New advisories']) {
      expect(await screen.findByRole('button', { name: new RegExp(tool) })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Assets' }));
    fireEvent.change(await screen.findByLabelText('Asset name'), { target: { value: 'Gate TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register asset' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to make changes on the watch desk.');
    expect(screen.queryByText(/auth_required/)).not.toBeInTheDocument();
  });
});
