/**
 * Emergency Services Dispatch distance note (FIX-emergency-services-003,
 * distance leg — CB-1451 W3).
 *
 * The Dispatch scenario's distance field flagged only negatives inline;
 * an over-max distance (past BOUNDS.QUANTITY_MAX = 10,000 km) showed no
 * field-level message — the only refusal was the submit-time guard,
 * which a priority error pre-empts, so the over-limit value sat there
 * silently (the walk observed the field's value rounding to
 * 1,000,000,000 with no message). The field now carries the submit
 * guard's own words as an inline note, mirroring the priority field's
 * note: "Distance must be between 0 and 10000 km."
 *
 * Pristine control: on the pre-fix panel the over-max leg fails — no
 * note renders for 999999999.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const runDomain = vi.fn(() => Promise.resolve({ data: { ok: true, result: {} } }));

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

import { EmergencyServicesActionPanel } from '@/components/emergency-services/EmergencyServicesActionPanel';

describe('Dispatch distance field-level note (FIX-emergency-services-003 distance leg)', () => {
  it('an over-max distance shows the named bound inline; in-range and negative legs behave', () => {
    render(<EmergencyServicesActionPanel />);
    const distance = screen.getByPlaceholderText('Distance km');

    fireEvent.change(distance, { target: { value: '999999999' } });
    expect(screen.getByText('Distance must be between 0 and 10000 km.')).toBeTruthy();

    fireEvent.change(distance, { target: { value: '500' } });
    expect(screen.queryByText('Distance must be between 0 and 10000 km.')).toBeNull();
    expect(screen.queryByText("Distance can't be negative.")).toBeNull();

    fireEvent.change(distance, { target: { value: '-1' } });
    expect(screen.getByText("Distance can't be negative.")).toBeTruthy();
    expect(screen.queryByText('Distance must be between 0 and 10000 km.')).toBeNull();
  });
});
