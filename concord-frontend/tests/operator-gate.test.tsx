/**
 * Operator screens (Debug, Lock, Platform, Meta, Audit, Federation, ...) show
 * server internals. Members see the admin-required state, never the screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const auth = vi.hoisted(() => ({ state: { user: null as null | { username: string; role?: string }, isLoading: false } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth.state }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { OperatorGate } from '@/components/lens/OperatorGate';

function renderGate() {
  return render(
    <OperatorGate lensId="debug">
      <p>server internals</p>
    </OperatorGate>,
  );
}

describe('OperatorGate', () => {
  beforeEach(() => { auth.state = { user: null, isLoading: false }; });

  it('shows a member the admin-required state, not the screen', () => {
    auth.state.user = { username: 'dizzy', role: 'member' };
    renderGate();
    expect(screen.getByText('Admin access required')).toBeInTheDocument();
    expect(screen.queryByText('server internals')).toBeNull();
  });

  it('shows a signed-out visitor the admin-required state', () => {
    renderGate();
    expect(screen.queryByText('server internals')).toBeNull();
  });

  it('shows nothing of the screen while the role is still loading', () => {
    auth.state = { user: null, isLoading: true };
    renderGate();
    expect(screen.getByRole('status')).toHaveTextContent('Checking access');
    expect(screen.queryByText('server internals')).toBeNull();
  });

  it.each(['admin', 'owner', 'founder', 'sovereign'])('opens the screen for %s', (role) => {
    auth.state.user = { username: 'op', role };
    renderGate();
    expect(screen.getByText('server internals')).toBeInTheDocument();
  });
});
