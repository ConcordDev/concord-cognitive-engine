/**
 * FIX-council-010: the Workbench Publish button never publishes.
 *
 * Review 2 (live GB-1842): attempt 1 fails with "check_required", attempt 2
 * with "duplicate blocked"; no minutes published, Archive empty, both passes.
 *
 * Root cause, verified on current main (1f83bfc5e9): Publish mints the minutes
 * DTU, then calls POST /api/dtus/:id/publish. publishDTU enforces the
 * publish gate (server/lib/dtu-publish-gate.js): a knowledge DTU needs a
 * current verification receipt, and the fresh minutes DTU has none — so the
 * publish refuses "check_required", and the panel drops the server's human
 * message and shows only the raw code. The first attempt DID mint the DTU,
 * so the second click mints again with the same title and the pipeline dedup
 * refuses it as "duplicate_blocked".
 *
 * Cure (panel-side only): Publish runs dtus.card-check on the minutes first
 * and publishes only when the gate clears, refusing in plain words when it
 * does not; a retry reuses the DTU an earlier attempt already saved (same
 * minutes) instead of minting a duplicate; a create refused as a duplicate
 * names what is duplicated. Fails on the pre-fix build, which never runs the
 * check, re-creates on retry, and surfaces raw codes.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const apiPostMock = vi.fn();
const runDomainMock = vi.fn();
const lensRunMock = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: { post: (...args: unknown[]) => apiPostMock(...args) },
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomainMock(...args) } },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  councilRejectSentence: () => null,
}));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({
  withContentLicense: (input: Record<string, unknown>) => input,
}));
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const Div = (props: Record<string, unknown>) => {
    const { initial: _i, animate: _a, exit: _e, transition: _t, ...rest } = props;
    return React.createElement('div', rest as React.HTMLAttributes<HTMLDivElement>);
  };
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    motion: { div: Div },
    useReducedMotion: () => true,
  };
});

import { CouncilActionPanel } from '@/components/council/CouncilActionPanel';

// Per-test server behaviour, reset in beforeEach.
let createResult: 'ok' | 'duplicate' = 'ok';
let publishFailures = 0;
let checkResult: 'clear' | 'refuted' = 'clear';

function installMocks() {
  runDomainMock.mockImplementation(async (_domain: string, action: string) => {
    // callMacro calls runDomain('council', action, { input }).
    if (action === 'deliberate') {
      return { data: { ok: true, result: { evaluations: [{ voice: 'Alice', weight: 1, score: 8, position: 'support' }], recommendation: 'Proceed', weightedScore: 8, consensus: 'agree' } } };
    }
    if (action === 'voteCount') {
      return { data: { ok: true, result: { tally: { for: 3, against: 0, abstain: 0 }, total: 3, forPercent: 100, passed: true, passThreshold: '67% supermajority', quorumMet: true } } };
    }
    if (action === 'generateMinutes') {
      return { data: { ok: true, result: { title: 'Council session — Approve the community garden budget', decisions: [{ decision: 'Approve the community garden budget', votedBy: 'council', passed: true }] } } };
    }
    return { data: { ok: false, error: 'unknown_macro' } };
  });
  apiPostMock.mockImplementation(async (url: string, body?: Record<string, unknown>) => {
    if (url === '/api/lens/run' && (body as { domain?: string })?.domain === 'dtu') {
      if (createResult === 'duplicate') return { data: { ok: false, error: 'duplicate_blocked' } };
      return { data: { ok: true, result: { dtu: { id: 'dtu_minutes_1' } } } };
    }
    if (url === '/api/dtus/dtu_minutes_1/publish') {
      if (publishFailures > 0) { publishFailures -= 1; return { data: { ok: false, error: 'publish failed' } }; }
      return { data: { ok: true, publicUrl: '/public/dtu_minutes_1', dtuId: 'dtu_minutes_1' } };
    }
    return { data: { ok: false, error: 'unknown_route' } };
  });
  lensRunMock.mockImplementation(async () => {
    if (checkResult === 'refuted') {
      return { data: { ok: true, result: { outcome: 'REFUTED', publishBlock: { error: 'refuted', message: 'A claim in it was shown false. Fix it and check again.' } } } };
    }
    return { data: { ok: true, result: { outcome: 'UNTESTABLE', claims: [], sources: 0, publishBlock: null } } };
  });
}

function createCalls() {
  return apiPostMock.mock.calls.filter(
    (c) => c[0] === '/api/lens/run' && (c[1] as { domain?: string })?.domain === 'dtu',
  );
}
function publishCalls() {
  return apiPostMock.mock.calls.filter((c) => c[0] === '/api/dtus/dtu_minutes_1/publish');
}
function checkCalls() {
  return lensRunMock.mock.calls.filter((c) => c[0] === 'dtus' && c[1] === 'card-check');
}

async function driveToPublish() {
  render(<CouncilActionPanel />);
  fireEvent.change(screen.getByLabelText('Motion text'), { target: { value: 'Approve the community garden budget' } });
  fireEvent.change(screen.getByLabelText('Positions (name for/against/abstain)'), { target: { value: 'Alice for\nBob for\nCarol for' } });
  fireEvent.click(screen.getByRole('button', { name: /Deliberate/ }));
  await screen.findByText(/1 evaluations/);
  fireEvent.click(screen.getByRole('button', { name: /^Vote/ }));
  await screen.findByText('PASSED.');
  fireEvent.click(screen.getByRole('button', { name: /Minutes/ }));
  await screen.findByText(/1 decisions/);
}

describe('Council Workbench Publish (FIX-council-010)', () => {
  beforeEach(() => {
    apiPostMock.mockReset();
    runDomainMock.mockReset();
    lensRunMock.mockReset();
    createResult = 'ok';
    publishFailures = 0;
    checkResult = 'clear';
    installMocks();
  });

  it('runs the check on the minutes, then publishes', async () => {
    await driveToPublish();
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));
    expect(await screen.findByText(/Minutes published/)).toBeTruthy();
    expect(checkCalls()).toHaveLength(1);
    expect(checkCalls()[0][2]).toEqual({ id: 'dtu_minutes_1' });
    expect(createCalls()).toHaveLength(1);
    expect(publishCalls()).toHaveLength(1);
  });

  it('a retry reuses the saved minutes instead of minting a duplicate', async () => {
    publishFailures = 1;
    await driveToPublish();
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));
    await screen.findByText(/publish failed/);
    expect(createCalls()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));
    expect(await screen.findByText(/Minutes published/)).toBeTruthy();
    expect(createCalls()).toHaveLength(1);
    expect(checkCalls()).toHaveLength(2);
    expect(publishCalls()).toHaveLength(2);
  });

  it('a duplicate save refuses in plain words naming what is duplicated', async () => {
    createResult = 'duplicate';
    await driveToPublish();
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));
    expect(await screen.findByText(/already saved under this title/)).toBeTruthy();
    expect(checkCalls()).toHaveLength(0);
    expect(publishCalls()).toHaveLength(0);
  });

  it('a refused check surfaces the gate message and never publishes', async () => {
    checkResult = 'refuted';
    await driveToPublish();
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));
    expect(await screen.findByText(/shown false\. Fix it and check again/)).toBeTruthy();
    expect(publishCalls()).toHaveLength(0);
  });
});
