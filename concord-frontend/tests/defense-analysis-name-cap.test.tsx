/**
 * FIX-defense-010 — the Analysis panel refused a 300-character threat
 * name nowhere: it assessed it and left it unsaved. Pin: names over
 * the server's 100-char cap are refused with a visible error before
 * the assessment runs; a name at the cap assesses normally.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const runDomain = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(), delete: vi.fn() },
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
}));
vi.mock('@/lib/agent-reply', () => ({ readAgentReply: () => null }));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => unknown) => fn(), pending: null }),
  RecallSlot: () => null,
}));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => ({ children, ...props }: Record<string, unknown>) => <div {...props}>{children as React.ReactNode}</div> }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<HTMLSpanElement, Record<string, unknown>>((props, ref) => <span data-testid={`icon-${name}`} ref={ref} {...props} />);
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, {
    get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]),
  });
});

import { DefenseActionPanel } from '@/components/defense/DefenseActionPanel';

const assessed = (name: string) => ({
  data: {
    ok: true,
    result: {
      threats: [{ threat: name, category: 'Test', likelihood: 50, impact: 50, riskScore: 25, severity: 'medium', mitigation: 'Develop response plan' }],
      critical: 0, total: 1, overallThreatLevel: 'medium', topThreat: name,
    },
  },
});

describe('FIX-defense-010 — analysis threat-name cap', () => {
  beforeEach(() => {
    runDomain.mockReset();
    runDomain.mockResolvedValue(assessed('x'.repeat(100)));
  });
  const fill = (name: string) => {
    fireEvent.change(screen.getByPlaceholderText('Threat name'), { target: { value: name } });
    fireEvent.change(screen.getByPlaceholderText('Category'), { target: { value: 'Test' } });
    fireEvent.change(screen.getByPlaceholderText('Likelihood %'), { target: { value: '50' } });
    fireEvent.change(screen.getByPlaceholderText('Impact %'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /Assess threat/ }));
  };
  it('refuses a 300-character name with a visible error and never assesses it', async () => {
    render(<DefenseActionPanel />);
    fill('x'.repeat(300));
    await waitFor(() => expect(screen.getByText('Threat name is too long (max 100 characters).')).toBeTruthy());
    expect(runDomain).not.toHaveBeenCalled();
  });
  it('assesses a 100-character name normally', async () => {
    render(<DefenseActionPanel />);
    fill('x'.repeat(100));
    await waitFor(() => expect(runDomain).toHaveBeenCalledWith('defense', 'threatAssessment', expect.objectContaining({ input: expect.anything() })));
    expect(screen.queryByText('Threat name is too long (max 100 characters).')).toBeNull();
  });
});
