/**
 * /lenses/accounting — Day Book wiring contract.
 * The page is the DayBook over the one server journal. The earlier tools are
 * its More tools page and the workbench drawer is kept. The old
 * generic-artifact CRUD sandbox and the CC wallet strip must not return.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { render } from './render-with-queries';
import React from 'react';

const registeredCommands: Array<{ id: string; keys: string; action: () => void }> = [];
vi.mock('@/hooks/useLensCommand', () => ({
  useLensCommand: (commands: Array<{ id: string; keys: string; action: () => void }>) => {
    registeredCommands.length = 0;
    registeredCommands.push(...commands);
  },
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'lens-shell' }, children),
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));

const dayBookProps: Array<{ room?: string }> = [];
vi.mock('@/components/accounting/DayBook', () => ({
  default: (props: { room?: string }) => {
    dayBookProps.push(props);
    return React.createElement('div', { 'data-testid': 'day-book', 'data-room': props.room });
  },
}));
const workbenchOpenCalls: boolean[] = [];
vi.mock('@/components/accounting/AccountingWorkbench', () => ({
  default: (props: { open: boolean }) => {
    workbenchOpenCalls.push(props.open);
    return React.createElement('div', { 'data-testid': 'workbench', 'data-open': String(props.open) });
  },
}));

import AccountingLens from '@/app/lenses/accounting/page';

beforeEach(() => {
  registeredCommands.length = 0;
  dayBookProps.length = 0;
  workbenchOpenCalls.length = 0;
});

describe('accounting lens — Day Book wiring', () => {
  it('renders DayBook as primary surface starting in Entries', () => {
    const { getByTestId } = render(<AccountingLens />);
    expect(getByTestId('day-book').getAttribute('data-room')).toBe('entries');
  });

  it('mounts AccountingWorkbench closed by default', () => {
    const { getByTestId } = render(<AccountingLens />);
    expect(getByTestId('workbench').getAttribute('data-open')).toBe('false');
  });

  it('keyboard commands drive real room state', () => {
    render(<AccountingLens />);
    const ids = registeredCommands.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['nav-books', 'nav-entries', 'nav-owed', 'nav-more', 'nav-reconcile', 'nav-reports', 'nav-taxpack', 'open-workbench']));
    const cmd = registeredCommands.find((c) => c.id === 'nav-reconcile');
    act(() => cmd!.action());
    expect(dayBookProps[dayBookProps.length - 1]?.room).toBe('reconcile');
    const open = registeredCommands.find((c) => c.id === 'open-workbench');
    act(() => open!.action());
    expect(workbenchOpenCalls[workbenchOpenCalls.length - 1]).toBe(true);
  });
});
