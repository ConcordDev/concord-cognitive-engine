/**
 * Defense page shell — Military Operations & Readiness redesign.
 * The page mounts the Battalion Board (older Defense panels
 * unmounted, records preserved) and owns only room state. Board
 * behaviour and the planning-aid boundary are pinned in
 * defense-battalionboard.test.tsx.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div data-testid="lens-shell">{children}</div>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({
  CrossLensRecentsPanel: () => null,
}));
vi.mock('@/components/defense/BattalionBoard', () => ({
  ROOMS: [
    ['dashboard', 'Dashboard'], ['units', 'Units'], ['personnel', 'Personnel'],
    ['equipment', 'Equipment'], ['training', 'Training'], ['orders', 'Orders'],
    ['logistics', 'Logistics'], ['intelligence', 'Intelligence'], ['contracts', 'Contracts'],
  ],
  default: ({ room, onRoomChange }: { room: string; onRoomChange: (r: string) => void }) => (
    <div data-testid="battalion-board">
      <span>room:{room}</span>
      <button type="button" onClick={() => onRoomChange('contracts')}>go contracts</button>
    </div>
  ),
}));

import DefenseLensPage from '@/app/lenses/defense/page';

describe('Defense Battalion Board page shell', () => {
  it('mounts the Battalion Board on Dashboard by default', () => {
    const { getByTestId, getByText } = render(<DefenseLensPage />);
    expect(getByTestId('lens-shell')).toBeInTheDocument();
    expect(getByTestId('battalion-board')).toBeInTheDocument();
    expect(getByText('room:dashboard')).toBeInTheDocument();
  });

  it('room state changes flow through the shell', () => {
    const { getByText } = render(<DefenseLensPage />);
    fireEvent.click(getByText('go contracts'));
    expect(getByText('room:contracts')).toBeInTheDocument();
  });
});
