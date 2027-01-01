import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ScenariosTab } from '@/components/sim/SimConsole';

const scenario = { id: 's1', name: 'TEST flood', description: 'River rise', modelType: 'monte_carlo', iterations: 100, variables: [], createdAt: '2026-12-25T00:00:00Z' };

describe('Sim scenarios', () => {
  it('asks before deleting a scenario', () => {
    const onDelete = vi.fn();
    const noop = vi.fn();
    render(<ScenariosTab scenarios={[scenario as never]} backendSims={[]} selectedId={null} onSelect={noop} onEdit={noop} onDelete={onDelete} onClone={noop} onRun={noop} onExport={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete TEST flood' }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('group', { name: 'Delete this scenario?' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete TEST flood' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith('s1');
  });
});
