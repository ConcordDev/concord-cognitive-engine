/**
 * FIX-security-009: heading-order skips (H1 straight to H3 on the Cases
 * dashboard and Vulns) and identical button names for different actions
 * (two "Add", two "Remove"). Headings step H1 -> H2 and the buttons
 * carry distinct accessible names.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, name: string) => {
    if (name === 'asset-list') return { data: { result: { assets: [] } } };
    if (name === 'vuln-list') return { data: { result: { vulns: [] } } };
    return {
      data: {
        result: {
          assets: 0,
          openVulns: 0,
          bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
          kev: 0,
          riskScore: 0,
          slaBreaches: 0,
          mttrDays: 0,
          posture: 'healthy',
        },
      },
    };
  }),
  apiHelpers: {},
}));

vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false, data: undefined }),
}));

import { VulnManager } from '@/components/security/VulnManager';
import { ThreatVulnPanel } from '@/components/security/ThreatVulnPanel';

describe('security a11y names and heading order (FIX-security-009)', () => {
  it('Vulnerability Manager is an H2 with distinct Add names', async () => {
    render(<VulnManager />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Vulnerability Manager' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add asset' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add vulnerability' })).toBeTruthy();
  });

  it('Scanner Remove buttons name their rows', () => {
    render(<ThreatVulnPanel />);
    const removes = screen.getAllByRole('button', { name: /^Remove (threat|system)/ });
    expect(removes.length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('Self-assessment says what it is: it scores what you type, it does not scan machines', () => {
    render(<ThreatVulnPanel />);
    expect(screen.getByRole('heading', { name: 'Security self-assessment' })).toBeTruthy();
    expect(screen.getByTestId('self-assessment-note').textContent).toMatch(/doesn.t connect to or scan your machines/);
    expect(screen.getByRole('button', { name: /Score it/ })).toBeTruthy();
    expect(screen.queryByText(/vulnerability scanner/i)).toBeNull();
  });
});
