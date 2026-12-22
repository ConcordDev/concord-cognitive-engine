/**
 * CRI Affected count field honesty (FIX-cri-008 — CB-1451 W5).
 *
 * The Crisis workbench's Affected count field stripped non-digits on
 * entry (onChange replace(/\D/g, '')), which silently ate a minus
 * sign: "-1" became "1" in the field, Severity computed from the
 * coerced value, and the server's GB-1539 refusal (checkPopulation ->
 * invalid_input, "never coerced") was unreachable from the UI. The
 * field now holds what the user typed (digits plus a leading minus),
 * invalidity is derived per render and named at the field in the
 * bounds guard's words, and the actions that consume the count
 * (Severity, Mint) refuse while it is invalid — the server refusal
 * stands as backstop.
 *
 * Pristine control: on the pre-fix panel the first leg fails — the
 * field shows "1" for a "-1" entry and no note renders.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const runDomain = vi.fn(() => Promise.resolve({ data: { ok: true, result: { severityLevel: 'low', severityScore: 35, responseProtocol: 'Standard incident process, scheduled review' } } }));

vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(() => Promise.resolve({ data: {} })), get: vi.fn(() => Promise.resolve({ data: {} })) },
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
}));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn(), label: '' }),
  RecallSlot: () => null,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({
  withContentLicense: (x: unknown) => x,
}));
vi.mock('@/lib/agent-reply', () => ({ readAgentReply: () => '' }));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import { CrisisActionPanel } from '@/components/cri/CrisisActionPanel';

const NOTE = 'Affected count must be between 0 and 10000000000.';

function fillForm(container: HTMLElement, affected: string) {
  fireEvent.change(screen.getByPlaceholderText(/Crisis name/), { target: { value: 'FIX-cri-008 test crisis' } });
  fireEvent.change(screen.getByLabelText('Event type'), { target: { value: 'outage' } });
  fireEvent.change(screen.getByPlaceholderText('duration hours'), { target: { value: '2' } });
  const field = screen.getByPlaceholderText('affected count') as HTMLInputElement;
  fireEvent.change(field, { target: { value: affected } });
  return field;
}

describe('FIX-cri-008 — affected count is never silently rewritten', () => {
  it('a -1 entry stays -1 in the field, is named at the field, and Severity is blocked', async () => {
    const { container } = render(<CrisisActionPanel />);
    const field = fillForm(container, '-1');
    expect(field.value).toBe('-1');
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Severity/ }));
    // The severity macro is never called with the invalid value.
    expect(runDomain.mock.calls.some((c) => c[1] === 'severityAssessment')).toBe(false);
    // The refusal speaks with the same words (feedback banner).
    expect(screen.getAllByText(NOTE).length).toBeGreaterThanOrEqual(1);
  });

  it('an over-max entry (10000000001) is named at the field too', () => {
    const { container } = render(<CrisisActionPanel />);
    const field = fillForm(container, '10000000001');
    expect(field.value).toBe('10000000001');
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it('a real regional count above the old 10,000 form cap is accepted', () => {
    const { container } = render(<CrisisActionPanel />);
    const field = fillForm(container, '2500000');
    expect(field.value).toBe('2500000');
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('a valid count shows no note and Severity runs with the typed value', async () => {
    const { container } = render(<CrisisActionPanel />);
    const field = fillForm(container, '25');
    expect(field.value).toBe('25');
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Severity/ }));
    const sev = runDomain.mock.calls.find((c) => c[1] === 'severityAssessment');
    expect(sev).toBeTruthy();
    expect((sev as unknown[])[2]).toMatchObject({ affectedCount: 25 });
  });
});
