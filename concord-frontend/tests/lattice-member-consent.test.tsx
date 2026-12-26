/**
 * A member who isn't an operator sees only Lattice's Consent section (their
 * own choice about training); brains, training, refresh, audit, federation,
 * repos and the "Open a brain" button are for operators.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const auth = vi.hoisted(() => ({ role: 'member' as string }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role }, isLoading: false, isAuthenticated: true }) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: React.PropsWithChildren) => <div>{children}</div> }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => undefined }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => undefined }));
vi.mock('@/components/lattice/ConsentPanel', () => ({ ConsentPanel: () => <div data-testid="consent-panel" /> }));
vi.mock('@/components/lattice/OverviewPanel', () => ({ OverviewPanel: () => <div data-testid="overview-panel" /> }));

import LatticeLensPage from '@/app/lenses/lattice/page';

describe('Lattice for a member', () => {
  it('shows only the Consent section, opened, and no Open a brain button', () => {
    auth.role = 'member';
    render(<LatticeLensPage />);
    const nav = screen.getByRole('navigation', { name: 'Lattice sections' });
    expect([...nav.querySelectorAll('button')].map((b) => b.textContent?.replace(/[a-z]$/, '').trim())).toEqual(['Consent']);
    expect(screen.getByTestId('consent-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-panel')).toBeNull();
    expect(screen.queryByText('Open a brain')).toBeNull();
    expect(screen.getByText(/The rest of Lattice is for the people who run Concord/)).toBeInTheDocument();
  });

  it('an operator still gets every section and the brain picker', () => {
    auth.role = 'admin';
    render(<LatticeLensPage />);
    const nav = screen.getByRole('navigation', { name: 'Lattice sections' });
    expect(nav.querySelectorAll('button').length).toBe(9);
    expect(screen.getByTestId('overview-panel')).toBeInTheDocument();
    expect(screen.getByText('Open a brain')).toBeInTheDocument();
  });
});
