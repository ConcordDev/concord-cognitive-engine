/// <reference types="@testing-library/jest-dom/vitest" />
/** An empty plumbing shop opens on its first step, not eight zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/viz', () => ({
  TimelineView: () => null,
  ChartKit: () => null,
}));
vi.mock('@/components/plumbing/ClientAutocomplete', () => ({
  ClientAutocomplete: () => null,
}));
vi.mock('@/components/plumbing/TechCertifications', () => ({
  TechCertifications: () => null,
}));

import { FieldServiceConsole } from '@/components/plumbing/FieldServiceConsole';

function ok(result: unknown) {
  return Promise.resolve({ data: { ok: true, result, error: null } });
}

const EMPTY_OPS = { jobsToday: 0, openJobs: 0, unassigned: 0, outstandingAR: 0, collected: 0, activePlans: 0, recurringRevenue: 0, lowStockParts: 0 };
const EMPTY_TECHS = { techs: [], count: 0 };
const EMPTY_BOARD = { lanes: [], unassigned: [], totalAssignments: 0, emergencyCount: 0 };
const EMPTY_PRICEBOOK = { items: [], count: 0, avgMarkupPct: 0, avgMarginPct: 0 };
const EMPTY_INVOICES = { invoices: [], count: 0, outstanding: 0, collected: 0 };
const EMPTY_PLANS = { plans: [], count: 0, dueSoon: 0, recurringRevenue: 0 };
const EMPTY_NOTICES = { notices: [], count: 0, byKind: {} };
const EMPTY_PARTS = { parts: [], count: 0, lowStock: [], inventoryValue: 0 };
const EMPTY_CLIENTS = { clients: [], count: 0 };
const EMPTY_INSPECTIONS = { inspections: [], count: 0, passCount: 0, failCount: 0, pendingCount: 0 };

function mockRoute(overrides: Record<string, () => Promise<unknown>> = {}) {
  const defaults: Record<string, () => Promise<unknown>> = {
    opsSummary: () => ok(EMPTY_OPS),
    techList: () => ok(EMPTY_TECHS),
    dispatchBoard: () => ok(EMPTY_BOARD),
    priceBookList: () => ok(EMPTY_PRICEBOOK),
    invoiceList: () => ok(EMPTY_INVOICES),
    planList: () => ok(EMPTY_PLANS),
    notifyLog: () => ok(EMPTY_NOTICES),
    partList: () => ok(EMPTY_PARTS),
    clientList: () => ok(EMPTY_CLIENTS),
    inspectionList: () => ok(EMPTY_INSPECTIONS),
  };
  const behaviors = { ...defaults, ...overrides };
  lensRun.mockImplementation((_domain: string, action: string) => {
    const fn = behaviors[action];
    if (fn) return fn();
    return ok({});
  });
}


beforeEach(() => lensRun.mockReset());

describe('Plumbing first screen', () => {
  it('an empty shop sees "Nothing on the board yet", and Book a call focuses the job title', async () => {
    mockRoute();
    render(<FieldServiceConsole />);
    expect(await screen.findByTestId('plumbing-clear-board')).toHaveTextContent('Nothing on the board yet');
    expect(screen.queryByText('Outstanding AR')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Book a call/ }));
    await waitFor(() => expect(document.activeElement?.id).toBe('plumbing-job-title'));
  });

  it('one open job brings the counters back', async () => {
    mockRoute({ opsSummary: () => ok({ ...EMPTY_OPS, openJobs: 1 }) });
    render(<FieldServiceConsole />);
    expect(await screen.findByText('Outstanding AR')).toBeInTheDocument();
    expect(screen.queryByTestId('plumbing-clear-board')).toBeNull();
  });
});
