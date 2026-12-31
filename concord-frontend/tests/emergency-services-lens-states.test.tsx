/**
 * Emergency Services page shell — Public Safety Dispatch Board redesign.
 * The page mounts the Dispatch Board (older CAD/agency/field/quake
 * panels unmounted, records preserved) and owns only room state.
 * Board behaviour and the standing 911 boundary are pinned in
 * emergency-dispatchboard.test.tsx.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'alex' } }) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div data-testid="lens-shell">{children}</div>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({
  CrossLensRecentsPanel: () => null,
}));
vi.mock('@/components/emergency-services/DispatchBoard', () => ({
  ROOMS: [
    ['board', 'Board'], ['incidents', 'Incidents'], ['units', 'Units'],
    ['triage', 'Triage'], ['timeline', 'Timeline'], ['readiness', 'Readiness'],
    ['quakes', 'Quakes'],
  ],
  default: ({ room, onRoomChange }: { room: string; onRoomChange: (r: string) => void }) => (
    <div data-testid="dispatch-board">
      <span>room:{room}</span>
      <button type="button" onClick={() => onRoomChange('quakes')}>go quakes</button>
    </div>
  ),
}));

import EmergencyServicesLensPage from '@/app/lenses/emergency-services/page';

describe('Emergency Services Dispatch Board page shell', () => {
  it('mounts the Dispatch Board on the Board room by default', () => {
    const { getByTestId, getByText } = render(<EmergencyServicesLensPage />);
    expect(getByTestId('lens-shell')).toBeInTheDocument();
    expect(getByTestId('dispatch-board')).toBeInTheDocument();
    expect(getByText('room:board')).toBeInTheDocument();
  });

  it('room state changes flow through the shell', () => {
    const { getByText } = render(<EmergencyServicesLensPage />);
    fireEvent.click(getByText('go quakes'));
    expect(getByText('room:quakes')).toBeInTheDocument();
  });
});
