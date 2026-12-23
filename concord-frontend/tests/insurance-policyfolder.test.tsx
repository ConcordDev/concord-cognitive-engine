/**
 * Insurance — The Policy Folder (Tier 2, money + advice off): honesty pins.
 *  - "This shows what you have recorded. It is not advice."
 *  - countdown and its date agree (same recorded renewal date)
 *  - hatched = no cover recorded; future start = not yet started
 *  - missing documents name their policy; source tags shown
 *  - no quote/buy/checkout/pay buttons; reminder only on server confirm
 *  - manifest REAL_WORKSPACE, no advice/quote/risk actions
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import PolicyFolder from '@/components/insurance/PolicyFolder';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const DAY = 86400000;
const dayStr = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

function summary() {
  const today = dayStr(0);
  const policies = [
    { id: 'p-health', carrier: 'TEST Health Co', policyNumber: 'H-1', kind: 'health', status: 'active', effectiveDate: dayStr(-347), renewalDate: dayStr(18), daysUntilRenewal: 18, annualPremium: 2400, deductible: 500, liabilityLimit: null, insuredName: null },
    { id: 'p-auto', carrier: 'TEST Auto Co', policyNumber: 'A-1', kind: 'auto', status: 'active', effectiveDate: dayStr(-100), renewalDate: dayStr(265), daysUntilRenewal: 265, annualPremium: null, deductible: null, liabilityLimit: null, insuredName: null },
    { id: 'p-travel', carrier: 'TEST Travel Co', policyNumber: 'T-1', kind: 'travel', status: 'not_yet_started', effectiveDate: dayStr(60), renewalDate: dayStr(90), daysUntilRenewal: 90, annualPremium: null, deductible: null, liabilityLimit: null, insuredName: null },
    { id: 'p-pet', carrier: 'TEST Pet Co', policyNumber: 'PET-9', kind: 'pet', status: 'active', effectiveDate: dayStr(-30), renewalDate: dayStr(335), daysUntilRenewal: 335, annualPremium: null, deductible: null, liabilityLimit: null, insuredName: null },
  ];
  return {
    today, policies,
    documents: [{ id: 'd1', policyId: 'p-health', title: 'Policy document', kind: 'policy', url: null, source: 'on_your_computer', carrier: 'TEST Health Co', policyNumber: 'H-1' }],
    missingDocuments: [{ policyId: 'p-pet', policyNumber: 'PET-9', carrier: 'TEST Pet Co', kind: 'pet', label: 'No document recorded for TEST Pet Co policy PET-9' }],
    claims: [{
      id: 'c1', carrier: 'TEST Health Co', policyId: 'p-health', policyNumber: 'H-1',
      description: 'TEST clinic visit', status: 'recorded', incidentDate: dayStr(-5),
      submittedDate: null, claimAmount: null, payoutAmount: null, outcomeNote: null,
      checklist: { incidentRecorded: true, documentsGathered: false, sentToInsurer: false, decisionRecorded: false },
    }],
    reminders: [],
    renewals: policies.map((p) => ({
      policyId: p.id, carrier: p.carrier, kind: p.kind, policyNumber: p.policyNumber,
      renewalDate: p.renewalDate, daysUntil: p.daysUntilRenewal, policyStatus: p.status, reminderRecorded: false,
    })).sort((a, b) => String(a.renewalDate).localeCompare(String(b.renewalDate))),
    nextRenewal: {
      policyId: 'p-health', carrier: 'TEST Health Co', kind: 'health', policyNumber: 'H-1',
      renewalDate: dayStr(18), daysUntil: 18, policyStatus: 'active', reminderRecorded: false,
    },
    counts: { policies: 4, types: 4, documents: 1, policiesMissingDocuments: 1, claims: 1, remindersOpen: 0, renewalsRecorded: 4 },
    basis: 'Counts are your recorded policies, document records, claim records and reminders in this folder.',
    note: 'This shows what you have recorded. It is not advice.',
  };
}

function setBackend() {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    switch (action) {
      case 'folder-summary': return ok(summary());
      case 'reminder-create': return ok({ reminder: { id: 'r1' } });
      case 'claim-update': return ok({ claim: { id: 'c1' } });
      case 'policy-detail': return ok({ policy: summary().policies[0], documents: [], payments: [], paidToDate: 0, claims: [] });
      case 'beneficiary-list': return ok({ beneficiaries: [], totalShare: 0, sharesRecorded: 0, balanced: false });
      default: return ok({});
    }
  });
}

describe('Insurance Policy Folder', () => {
  beforeEach(setBackend);

  it('shows recorded-only honesty line and rooms once', async () => {
    render(<PolicyFolder />);
    expect(await screen.findByText(/This shows what you have recorded\. It is not advice\./)).toBeTruthy();
    expect(screen.getByText(/does not sell insurance, quote prices, determine coverage, or file claims/)).toBeTruthy();
    for (const room of ['Policies', 'Cover', 'Claims', 'Documents', 'Renewals']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
    expect(screen.queryByText(/Simulated/)).toBeNull();
  });

  it('countdown agrees with its recorded date; hatched and not-yet-started are distinct', async () => {
    render(<PolicyFolder />);
    expect(await screen.findByText('Renews in 18 days')).toBeTruthy();
    expect(screen.getAllByText(new RegExp(fmt(dayStr(18)).replace(/ /g, '\\s'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No cover recorded here — check your documents/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Not yet started/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Solid = cover recorded/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`Today, ${fmt(dayStr(0))}`))).toBeTruthy();
  });

  it('missing documents name their policy; gathered carry source tags', async () => {
    render(<PolicyFolder />);
    expect(await screen.findByText('No document recorded for TEST Pet Co policy PET-9')).toBeTruthy();
    expect(screen.getByText('On your computer')).toBeTruthy();
    expect(screen.getByText('Policy document')).toBeTruthy();
  });

  it('no quote/buy/checkout/pay buttons; sole amber reminder confirms via server', async () => {
    render(<PolicyFolder />);
    const btn = await screen.findByRole('button', { name: /Add renewal reminder/ });
    expect(screen.queryByRole('button', { name: /quote|buy|checkout|pay now|get covered/i })).toBeNull();
    fireEvent.click(btn);
    expect(await screen.findByText(/Renewal reminder recorded for/)).toBeTruthy();
    expect(lensRunMock).toHaveBeenCalledWith('insurance', 'reminder-create',
      expect.objectContaining({ policyId: 'p-health', dueDate: dayStr(18), kind: 'renewal' }));
  });

  it('claims checklist is user-marked and never predicts an outcome', async () => {
    render(<PolicyFolder />);
    await screen.findByText(/This shows what you have recorded/);
    fireEvent.click(screen.getByRole('button', { name: /^Claims$/ }));
    expect(await screen.findByText(/Recording a claim here does not file anything with an insurer/)).toBeTruthy();
    expect(screen.getByText(/Status you recorded: recorded/)).toBeTruthy();
    const box = screen.getByLabelText(/Documents gathered for claim/);
    fireEvent.click(box);
    expect(await screen.findByText(/Marked “Documents gathered” as recorded by you/)).toBeTruthy();
    expect(lensRunMock).toHaveBeenCalledWith('insurance', 'claim-update',
      expect.objectContaining({ id: 'c1', checklist: { documentsGathered: true } }));
    expect(screen.queryByText(/likely to be approved|expected payout|guaranteed/i)).toBeNull();
  });

  it('policies room shows unrecorded premium honestly and counts basis', async () => {
    render(<PolicyFolder />);
    await screen.findByText(/This shows what you have recorded/);
    fireEvent.click(screen.getByRole('button', { name: /^Policies$/ }));
    expect(await screen.findByText(/Showing 4 of 4 recorded policies/)).toBeTruthy();
    expect(screen.getAllByText(/Premium not recorded/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Recorded premium/)).toBeTruthy();
  });

  it('manifest is REAL_WORKSPACE with no advice/quote/risk actions', () => {
    const m = LENS_MANIFESTS.find((x: any) => x.domain === 'insurance') as any;
    expect(m).toBeTruthy();
    expect(m.dataTier).toBe('REAL_WORKSPACE');
    const actions = (m.actions || []).join(' ');
    expect(actions).not.toMatch(/coverageGap|riskScore|fraud|benefitComparison|renewalForecast|lossRun/);
    expect(m.emptyState.caption).toMatch(/not advice/);
  });
});
