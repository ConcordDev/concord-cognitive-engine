/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
let flagOn = true;
vi.mock('@/hooks/useClientConfig', () => ({
  useClientConfig: () => ({ flags: { worldDensity: false, sharedComputers: flagOn } }),
}));
import { SharedComputersPanel } from './SharedComputersPanel';

// TEST fixtures: shapes copied from the server shared-computers status.
const machine = { id: 'scm_1', name: 'Spare laptop', status: 'active',
  keyPrefix: 'sc_abcdefg', createdAt: 1766740800000, lastSeenAt: 1766740860000, removedAt: null };
const doneJob = { id: 'scj_1', kind: 'engine.swmm.runoff', label: 'EPA SWMM runoff check',
  status: 'done', attempts: 0, machineId: 'scm_1', request: { rainMm: 25 },
  result: { status: 'PASS', values: { outfallVolumeM3: 240, relError: 0.04 },
    note: 'Ran on Spare laptop; kernel hash matches the catalogue kernel.',
    provenance: { kernelVerified: true } },
  refusalReason: null, createdAt: 1766740800000, finishedAt: 1766740860000 };

let status: Record<string, unknown>;
beforeEach(() => {
  flagOn = true;
  status = { enabled: true, machines: [], jobs: [], jobsTotal: 0, ledger: [], ledgerTotal: 0 };
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'status') {
      // Separate jobs/ledger pagination (pass 2): honour jobsLimit.
      const jobsLimit = Number(input.jobsLimit ?? input.limit ?? 20);
      const jobs = (status.jobs as unknown[]).slice(0, jobsLimit);
      return { data: { ok: true, result: { ...status, jobs } } };
    }
    if (action === 'pair-start') {
      return { data: { ok: true, result: { code: 'ABCD-EFGH-JKMN', name: input.name,
        expiresAt: Date.now() + 600_000, message: 'Type this code on your computer within 10 minutes. It works once.' } } };
    }
    if (action === 'enqueue') {
      status = { ...status, jobs: [doneJob], jobsTotal: 1,
        ledger: [{ id: 'e1', machineId: 'scm_1', kind: 'finished',
          detail: 'EPA SWMM runoff check: PASS (kernel verified)', at: 1766740860000 }],
        ledgerTotal: 1 };
      return { data: { ok: true, result: { job: doneJob } } };
    }
    if (action === 'pause' || action === 'resume' || action === 'remove') {
      return { data: { ok: true, result: { message: 'Done.' } } };
    }
    throw new Error(`unexpected ${action}`);
  });
});
afterEach(() => cleanup());

describe('SharedComputersPanel', () => {
  it('flag off: honest off state, no pairing offered, no server call', async () => {
    flagOn = false;
    render(<SharedComputersPanel />);
    expect(await screen.findByText(/switched off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add my computer/ })).toBeNull();
    expect(lensRun).not.toHaveBeenCalled();
  });

  it('empty state is honest; pairing shows the one-time code and expiry', async () => {
    render(<SharedComputersPanel />);
    expect(await screen.findByText('No computers paired yet.')).toBeInTheDocument();
    expect(screen.getByText(/Nothing yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Spare laptop'), { target: { value: 'Spare laptop' } });
    fireEvent.click(screen.getByRole('button', { name: /Add my computer/ }));
    expect(await screen.findByText('ABCD-EFGH-JKMN')).toBeInTheDocument();
    expect(screen.getAllByText(/It works once/).length).toBeGreaterThan(0);
  });

  it('machine, job result, and ledger render; remove asks first', async () => {
    status = { enabled: true, machines: [machine], jobs: [doneJob], jobsTotal: 1,
      ledger: [{ id: 'e1', machineId: 'scm_1', kind: 'paired', detail: 'Spare laptop', at: 1766740800000 }],
      ledgerTotal: 1 };
    render(<SharedComputersPanel />);
    expect(await screen.findByText('Spare laptop')).toBeInTheDocument();
    expect(screen.getByText(/outfallVolumeM3: 240/)).toBeInTheDocument();
    expect(screen.getByText(/kernel hash matches/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove$/ }));
    expect(await screen.findByText(/Its key stops at once/)).toBeInTheDocument();
    expect(lensRun.mock.calls.filter((c) => c[1] === 'remove')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove it' }));
    await waitFor(() => expect(
      lensRun.mock.calls.filter((c) => c[1] === 'remove')).toHaveLength(1));
  });

  it('pass 2: jobs show-more works when the ledger is short', async () => {
    const manyJobs = Array.from({ length: 25 }, (_, i) => ({
      ...doneJob, id: `scj_${i}`, label: `Job number ${i}` }));
    status = { enabled: true, machines: [machine], jobs: manyJobs, jobsTotal: 25,
      ledger: [{ id: 'e1', machineId: 'scm_1', kind: 'paired', detail: 'Spare laptop', at: 1766740800000 }],
      ledgerTotal: 1 };
    render(<SharedComputersPanel />);
    expect(await screen.findByText(/Showing 20 of 25 jobs/)).toBeInTheDocument();
    expect(screen.queryByText(/Job number 24/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show more jobs/ }));
    expect(await screen.findByText(/Job number 24/)).toBeInTheDocument();
  });

  it('pass 2: an empty numeric field is not queued as 0', async () => {
    status = { enabled: true, machines: [machine], jobs: [], jobsTotal: 0, ledger: [], ledgerTotal: 0 };
    render(<SharedComputersPanel />);
    expect(await screen.findByText('Spare laptop')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Rain/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Queue for my computer' }));
    expect(await screen.findByText(/needs a number/)).toBeInTheDocument();
    expect(lensRun.mock.calls.filter((c) => c[1] === 'enqueue')).toHaveLength(0);
  });

  it('pass 2: pairing code display clears when it expires', async () => {
    lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      if (action === 'status') return { data: { ok: true, result: status } };
      if (action === 'pair-start') {
        return { data: { ok: true, result: { code: 'ABCD-EFGH-JKMN', name: input.name,
          expiresAt: Date.now() + 300, message: 'Type this code on your computer within 10 minutes. It works once.' } } };
      }
      throw new Error(`unexpected ${action}`);
    });
    render(<SharedComputersPanel />);
    expect(await screen.findByText('No computers paired yet.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Spare laptop'), { target: { value: 'Spare laptop' } });
    fireEvent.click(screen.getByRole('button', { name: /Add my computer/ }));
    expect(await screen.findByText('ABCD-EFGH-JKMN')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('ABCD-EFGH-JKMN')).toBeNull(),
      { timeout: 4000 });
    expect(screen.getByText(/expired/i)).toBeInTheDocument();
  });

  it('load failure is shown, never a false empty list', async () => {
    lensRun.mockImplementation(async () => { throw new Error('network down'); });
    render(<SharedComputersPanel />);
    expect(await screen.findByText(/network down/)).toBeInTheDocument();
    expect(screen.queryByText('No computers paired yet.')).toBeNull();
  });
});
