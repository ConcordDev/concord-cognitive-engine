/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * Daily "today" is the browser/profile calendar day.
 * 2026-10-10 21:58 America/New_York is 2026-10-11 01:58 UTC — the diary
 * page must head Saturday Oct 10, save under 2026-10-10, and show that
 * entry in the 2026 slot after reload.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const FIXED = new Date('2026-10-11T01:58:00.000Z');
const ORIGINAL_TZ = process.env.TZ;

const { store, lensRun } = vi.hoisted(() => ({
  store: { entries: [] as Array<Record<string, unknown>> },
  lensRun: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'tester', timezone: 'America/New_York' } }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import DailyLensPage from '@/app/lenses/daily/page';

function mockMacros() {
  lensRun.mockImplementation((spec: { action: string; input?: Record<string, string> }) => {
    const name = spec.action; const params = spec.input || {};
    if (name === 'diary-page') {
      const date = params.date;
      const year = Number(date.slice(0, 4));
      return Promise.resolve({ data: { ok: true, result: {
        date, timezone: params.timezone,
        slots: [0, 1, 2, 3, 4].map((back) => ({
          year: year - back, date: `${year - back}${date.slice(4)}`, adjusted: false,
          entries: store.entries.filter((e) => e.date === `${year - back}${date.slice(4)}`),
        })),
        daysWrittenThisMonth: { written: store.entries.length ? 1 : 0, totalDays: 31, dates: store.entries.length ? [date] : [] },
        privacy: "Private to you. Stored on Concord's server, not encrypted.",
      } } });
    }
    if (name === 'entry-create') {
      const entry = { id: 'e1', title: params.title || '', body: params.body, mood: null, tags: [], media: [], date: params.date, createdAt: '', updatedAt: '' };
      store.entries = [entry];
      return Promise.resolve({ data: { ok: true, result: { entry } } });
    }
    if (name === 'entry-list') return Promise.resolve({ data: { ok: true, result: { entries: store.entries } } });
    if (name === 'journal-list') return Promise.resolve({ data: { ok: true, result: { journals: [{ id: 'j1', name: 'Journal', color: '#6d93c4', entryCount: store.entries.length }] } } });
    if (name === 'lock-status') return Promise.resolve({ data: { ok: true, result: { locked: false, hint: null, note: 'Hide on this device only — this is not encryption.' } } });
    return Promise.resolve({ data: { ok: true, result: { tags: [], templates: [], prompt: '' } } });
  });
}

describe('Daily lens local calendar day', () => {
  beforeEach(() => {
    process.env.TZ = 'America/New_York';
    vi.useFakeTimers({ toFake: ['Date'], now: FIXED });
    store.entries = [];
    lensRun.mockReset();
    localStorage.clear();
    mockMacros();
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  it('heads Saturday Oct 10 2026, saves 2026-10-10, shows it after reload', async () => {
    const first = render(<DailyLensPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Saturday, October 10, 2026' })).toBeInTheDocument();
    const pageCall = lensRun.mock.calls.find((c) => c[0].action === 'diary-page');
    expect(pageCall[0].input.date).toBe('2026-10-10');
    expect(pageCall[0].input.today).toBe('2026-10-10');

    fireEvent.change(screen.getByLabelText('Diary entry'), { target: { value: 'Saturday night notes' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Save entry/ })[0]);
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[0].action === 'entry-create')).toBe(true));
    const create = lensRun.mock.calls.find((c) => c[0].action === 'entry-create');
    expect(create[0].input).toMatchObject({ date: '2026-10-10', today: '2026-10-10', body: 'Saturday night notes' });
    expect(await screen.findByText(/inked into the 2026 slot/)).toBeInTheDocument();

    first.unmount();
    render(<DailyLensPage />);
    expect(await screen.findByText('Saturday night notes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Saturday, October 10, 2026' })).toBeInTheDocument();
  });
});
