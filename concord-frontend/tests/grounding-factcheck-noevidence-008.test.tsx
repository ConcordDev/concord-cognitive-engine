/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-grounding-008 — Fact check on a bare claim returned a bare
 * "Unverifiable" with 0 sources, and the check was written into the
 * audit trail as a finding. Panel-side re-check (the office's
 * recorded order): the handler's no-evidence branch deliberately
 * answers { message: "No evidence provided.", verdict:
 * "unverifiable" } — a contract pinned in
 * server/tests/grounding-verification-input.test.js — but no check
 * ran: nothing was scored. The panel announced the decline as a
 * verdict ("Verdict: unverifiable") and recorded it via
 * recordCheck. The panel now surfaces the handler's message with
 * the remedy when it sent no evidence, and keeps the phantom
 * check off the verdict card and out of the audit trail. A scored
 * verdict (evidence supplied) keeps the verdict path. On the
 * pristine panel the no-evidence case announces a verdict and
 * records the check, and this test fails.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls = vi.hoisted(() => [] as Array<{ action: string; input: Record<string, unknown> }>);
const factCheckResult = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string, input: Record<string, unknown>) => {
    calls.push({ action, input });
    if (action === 'factCheck') return { data: { ok: true, result: factCheckResult.current } };
    return { data: { ok: true, result: {} } };
  }),
  api: { post: vi.fn(async () => ({ data: {} })), get: vi.fn(async () => ({ data: {} })) },
  apiHelpers: {},
}));
vi.mock('@/lib/agent-reply', () => ({ readAgentReply: () => ({ ok: false, reason: 'n/a' }) }));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));
vi.mock('@/components/common/StickyDeleteConfirm', () => ({ StickyDeleteConfirm: () => null }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: (_t, tag: string) => (props: Record<string, unknown>) => {
    const { initial, animate, exit, transition, ...rest } = props as Record<string, unknown>;
    void initial; void animate; void exit; void transition;
    return React.createElement(tag as string, rest, (props as { children?: unknown }).children as React.ReactNode);
  } }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { ClaimVerificationPanel } from '@/components/grounding/ClaimVerificationPanel';

const CLAIM = 'Water boils at 100 °C at sea level';

async function runFactCheck(withEvidence: boolean) {
  render(<ClaimVerificationPanel />);
  fireEvent.change(screen.getByLabelText('Claim'), { target: { value: CLAIM } });
  if (withEvidence) {
    fireEvent.change(screen.getByPlaceholderText('Evidence text…'), {
      target: { value: 'Water is a compound of hydrogen and oxygen, confirmed by chemistry' },
    });
  }
  fireEvent.click(screen.getByRole('button', { name: /Fact check/ }));
}

describe('FIX-grounding-008 — a no-evidence run is a decline, not a verdict', () => {
  beforeEach(() => { calls.length = 0; });

  it('no evidence: the handler message + remedy shows; no verdict, no audit record', async () => {
    factCheckResult.current = { message: 'No evidence provided.', verdict: 'unverifiable' };
    await runFactCheck(false);
    expect(await screen.findByText(/Add at least one evidence item to score this claim/)).toBeTruthy();
    expect(screen.queryByText(/Verdict:/)).toBeNull();
    expect(calls.filter((c) => c.action === 'recordCheck')).toHaveLength(0);
  });

  it('with evidence: a scored verdict still announces and records as before', async () => {
    factCheckResult.current = {
      verdict: 'likely true', confidence: 0.92, evidenceCount: 1,
      breakdown: { supporting: { count: 1 }, contradicting: { count: 0 }, neutral: { count: 0 } },
    };
    await runFactCheck(true);
    expect(await screen.findByText(/Verdict: likely true/)).toBeTruthy();
    await waitFor(() => expect(calls.filter((c) => c.action === 'recordCheck')).toHaveLength(1));
  });
});
