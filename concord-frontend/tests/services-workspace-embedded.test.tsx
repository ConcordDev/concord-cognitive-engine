import React from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/services/ServicesDeskPanel', () => ({ ServicesDeskPanel: () => <p>desk panel</p> }));
vi.mock('@/components/services/BookingSuite', () => ({ BookingSuite: () => <p>suite panel</p> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null }) }));

import { ServicesWorkspace } from '@/components/services/ServicesWorkspace';

it('switches booking views inside Projects without its own shell', () => {
  render(<ServicesWorkspace embedded />);
  expect(screen.getByText('desk panel')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Booking suite' }));
  expect(screen.getByText('suite panel')).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Booking suite' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByText('desk panel')).not.toBeInTheDocument();
});
