/**
 * Chambers shared open matter + one data version (Legal dossier step 5).
 * Picking a matter in Matters preselects it in the timer; billing time bumps
 * the data version so other rooms refetch without a reload.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useOpenMatter, useLegalDataVersion, setOpenMatter, bumpLegalData, getOpenMatterId, __resetMatterContext,
} from '@/components/legal/chambers/matterContext';

beforeEach(() => { window.history.replaceState({}, '', '/lenses/legal'); __resetMatterContext(); });

describe('matterContext', () => {
  it('open matter is shared and kept in the URL', () => {
    const a = renderHook(() => useOpenMatter());
    const b = renderHook(() => useOpenMatter());
    act(() => setOpenMatter('m_1'));
    expect(a.result.current).toBe('m_1');
    expect(b.result.current).toBe('m_1');
    expect(new URLSearchParams(window.location.search).get('matter')).toBe('m_1');
    act(() => setOpenMatter(''));
    expect(window.location.search).toBe('');
    expect(getOpenMatterId()).toBe('');
  });
  it('bumping data moves the version every subscriber sees', () => {
    const v = renderHook(() => useLegalDataVersion());
    const before = v.result.current;
    act(() => bumpLegalData());
    expect(v.result.current).toBe(before + 1);
  });
  it('reads ?matter= on load', () => {
    window.history.replaceState({}, '', '/lenses/legal?matter=m_9');
    __resetMatterContext();
    expect(getOpenMatterId()).toBe('m_9');
  });
});

import { vi } from 'vitest';
import { render, waitFor, screen } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

describe('TimeTracker follows the shared context', () => {
  it('preselects the open matter and refetches when data changes elsewhere', async () => {
    const { TimeTracker } = await import('@/components/legal/TimeTracker');
    lensRunMock.mockImplementation((arg: { action: string }) => {
      const r: Record<string, unknown> = {
        'matters-list': { matters: [{ id: 'm_1', name: 'Harbour' }, { id: 'm_2', name: 'Other' }] },
        'timer-list': { timers: [] },
        'time-entries-list': { entries: [] },
      };
      return Promise.resolve({ data: { ok: true, result: r[arg.action] || {} } });
    });
    act(() => setOpenMatter('m_2'));
    render(React.createElement(TimeTracker));
    await waitFor(() => expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('m_2'));
    const listCalls = () => lensRunMock.mock.calls.filter((c) => (c[0] as { action: string }).action === 'time-entries-list').length;
    const before = listCalls();
    act(() => bumpLegalData());
    await waitFor(() => expect(listCalls()).toBe(before + 1));
  });
});

describe('Sample matter (dossier step 15)', () => {
  it('empty Matters offers a sample; adding it calls the server and a banner can remove it', async () => {
    const { MattersPanel } = await import('@/components/legal/MattersPanel');
    let hasSample = false;
    lensRunMock.mockImplementation((arg: { action: string }) => {
      const r: Record<string, unknown> = {
        'matters-list': { matters: hasSample ? [{ id: 's1', number: 'MAT-1', name: 'Sample matter', clientName: 'X', matterType: 'litigation', billingType: 'hourly', hourlyRate: 0, status: 'open', sample: true }] : [] },
        'contacts-list': { contacts: [] },
        'sample-matter-add': { matterId: 's1' },
        'sample-matter-remove': { removed: 5 },
      };
      if (arg.action === 'sample-matter-add') hasSample = true;
      if (arg.action === 'sample-matter-remove') hasSample = false;
      return Promise.resolve({ data: { ok: true, result: r[arg.action] || {} } });
    });
    const { fireEvent } = await import('@testing-library/react');
    render(React.createElement(MattersPanel));
    fireEvent.click(await screen.findByText('Or try a sample matter first'));
    fireEvent.click(await screen.findByText('Remove sample'));
    await waitFor(() => expect(screen.getByText('Or try a sample matter first')).toBeTruthy());
    const actions = lensRunMock.mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(actions).toContain('sample-matter-add');
    expect(actions).toContain('sample-matter-remove');
  });
});
