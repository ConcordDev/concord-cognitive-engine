/**
 * FIX-environment-007 (label leg): every form element in the
 * environment lens must carry an accessible name. The live walk found
 * six without one — the Air quality actions ZIP textbox (visible
 * label unassociated), the four Diversion parameter-row textboxes,
 * and the Trends survey count spinbutton.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens-primitives/CalcPanel', () => ({
  CalcPanel: (props: { left?: { render?: React.ReactNode }; right?: { render?: React.ReactNode } }) => (
    <div>
      {props.left?.render}
      {props.right?.render}
    </div>
  ),
}));

vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, isError: false, error: null, data: undefined }),
}));

vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
  lensRun: vi.fn(),
}));

vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({
  withContentLicense: (x: unknown) => x,
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) },
  ),
  AnimatePresence: (props: { children?: React.ReactNode }) => <>{props.children}</>,
}));

import { ComplianceDiversionPanel } from '@/components/environment/ComplianceDiversionPanel';
import { FieldMonitoringPanel } from '@/components/environment/FieldMonitoringPanel';
import { AirQualityActionStack } from '@/components/environment/AirQualityActionStack';

describe('environment form labels (FIX-environment-007)', () => {
  it('labels the Diversion parameter-row inputs', () => {
    render(<ComplianceDiversionPanel />);
    for (const name of ['Parameter name', 'Parameter value', 'Parameter unit', 'Parameter minimum', 'Parameter maximum']) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
  });

  it('labels the survey date and count inputs', () => {
    render(<FieldMonitoringPanel />);
    expect(screen.getByLabelText('Survey date')).toBeInTheDocument();
    expect(screen.getByLabelText('Survey count')).toBeInTheDocument();
  });

  it('associates the ZIP label with the air-quality ZIP input', () => {
    render(<AirQualityActionStack />);
    expect(screen.getByLabelText('ZIP')).toBeInTheDocument();
  });
});
