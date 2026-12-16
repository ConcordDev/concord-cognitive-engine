// FIX-science-007 pin: an Experiment whose End Date precedes its Start Date
// shows the date-order note and the Create button stays disabled; a valid
// order clears both.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const create = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, isError: false, error: null, refetch: vi.fn(), create, update: vi.fn(), remove: vi.fn() }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

import { ArtifactsPanel } from '@/components/science/ArtifactsPanel';

beforeEach(() => { vi.clearAllMocks(); });

describe('experiment date-order gate (FIX-science-007)', () => {
  it('blocks a save whose End Date precedes its Start Date', () => {
    render(<ArtifactsPanel artifactType="Experiment" />);
    fireEvent.click(screen.getAllByRole('button', { name: /New Experiment/ })[0]);
    fireEvent.change(screen.getByPlaceholderText('Artifact title...'), { target: { value: 'T7 Bad Order' } });
    const dates = Array.from(document.querySelectorAll('input[type="date"]'));
    expect(dates.length).toBe(2);
    fireEvent.change(dates[0], { target: { value: '2026-12-10' } });
    fireEvent.change(dates[1], { target: { value: '2026-11-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('End Date is before Start Date');
    const createBtn = screen.getByRole('button', { name: /^Create$/ });
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(createBtn);
    expect(create).not.toHaveBeenCalled();
    // Fixing the order clears the note and enables the save.
    fireEvent.change(dates[1], { target: { value: '2026-12-20' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((createBtn as HTMLButtonElement).disabled).toBe(false);
  });
});
