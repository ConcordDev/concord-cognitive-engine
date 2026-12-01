/**
 * FIX-science-009 (undo leg): a confirmed artifact delete used to commit
 * immediately — final, no undo. It now sits in an undo window: the card
 * hides, a toast offers Undo, and the server delete (remove) fires only
 * when the window lapses.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const remove = vi.fn(async () => {});
const items = [
  { id: 'exp1', title: 'Probe A', meta: { status: 'planned' }, data: {}, createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z' },
];

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items, isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove,
  }),
}));

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

import { ArtifactsPanel } from './ArtifactsPanel';

beforeEach(() => {
  remove.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function deleteProbeA() {
  fireEvent.click(screen.getByRole('button', { name: /^Delete$/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete “Probe A”? Confirm' }));
}

describe('ArtifactsPanel — delete undo window (FIX-science-009)', () => {
  it('a confirmed delete waits in the undo window; Undo restores the card and nothing commits', () => {
    render(<ArtifactsPanel artifactType="Experiment" />);
    expect(screen.getByText('Probe A')).toBeInTheDocument();

    deleteProbeA();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByText('Probe A')).not.toBeInTheDocument();
    expect(screen.getByText('Deleted “Probe A”.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Probe A')).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(10000); });
    expect(remove).not.toHaveBeenCalled();
  });

  it('the delete commits when the undo window lapses', () => {
    render(<ArtifactsPanel artifactType="Experiment" />);
    deleteProbeA();
    expect(remove).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(6000); });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('exp1');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});
