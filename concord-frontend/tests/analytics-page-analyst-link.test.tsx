/**
 * /lenses/analytics — The Green-Bar page shell (approved look
 * 2026-12-22 09:07 ET). The floating "Ask the analyst" pill is gone:
 * dossier FIX-analytics-005 holds chat context scoping (the brain
 * answered platform-scope figures against actor-scoped data), so the
 * label over-promised. The page mounts GreenBar rooms once instead.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children, subtitle }: { children?: React.ReactNode; subtitle?: string }) =>
    React.createElement('div', null, React.createElement('p', null, subtitle), children),
}));
vi.mock('@/components/analytics/GreenBar', () => ({
  GreenBar: () => React.createElement('section', { 'aria-label': 'Analytics The Green-Bar' }, 'Green-Bar rooms'),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => undefined }));

import AnalyticsPage from '@/app/lenses/analytics/page';

describe('analytics page — Green-Bar shell', () => {
  it('mounts the Green-Bar with seed/hash subtitle', () => {
    render(<AnalyticsPage />);
    expect(screen.getByLabelText('Analytics The Green-Bar')).toBeTruthy();
    expect(screen.getByText(/seed and hash on every sheet/)).toBeTruthy();
  });

  it('no Ask-the-analyst pill while chat context scoping is held', () => {
    render(<AnalyticsPage />);
    expect(screen.queryByRole('link', { name: /Ask the analyst/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions/ })).toBeNull();
  });
});
