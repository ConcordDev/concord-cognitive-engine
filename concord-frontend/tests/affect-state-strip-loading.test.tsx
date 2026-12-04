/**
 * FIX-affect-008 (CLS leg): the affect state strip sits above the view
 * tabs, so its loading branch must reserve the loaded strip's layout.
 * The old one-line spinner let the session row + health banner + seven
 * dimension cards mount over it and push the tabs/panels down.
 */

import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/affect/useAffectAts', () => ({
  useAffectAts: () => ({
    sessionId: '',
    setSessionId: vi.fn(),
    dimValues: [],
    healthData: null,
    overallScore: null,
    warnings: [],
    resetAffect: { mutate: vi.fn(), isPending: false, isSuccess: false, isError: false, error: null },
    canControlSession: true,
    isLoading: true,
    isError: false,
  }),
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) },
  ),
}));

import { AffectStateStrip } from '@/components/affect/AffectStateStrip';

describe('AffectStateStrip loading layout (FIX-affect-008)', () => {
  it('reserves the loaded strip layout instead of a one-line spinner', () => {
    const { container, getByText } = render(<AffectStateStrip />);

    const status = container.querySelector('[role="status"]');
    expect(status).toBeTruthy();
    expect(status?.getAttribute('aria-busy')).toBe('true');
    expect(getByText(/Loading affect state/i)).toBeInTheDocument();

    const loading = container.querySelector('[data-testid="affect-state-loading"]');
    expect(loading).toBeTruthy();
    expect(container.querySelector('.animate-spin')).toBeNull();

    const grid = loading?.querySelector('.grid');
    expect(grid?.className).toContain('lg:grid-cols-7');
    expect(grid?.querySelectorAll(':scope > .panel')).toHaveLength(7);
  });
});
