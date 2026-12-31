/**
 * Daily Five-Year Diary — rooms, five slots, blank years, privacy copy,
 * save inks only on server confirm. Mocked lensRun in the real shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'tester', timezone: 'America/New_York' }, isLoading: false, isAuthenticated: true }),
}));

import FiveYearDiary, { mediaSrc } from '@/components/daily/FiveYearDiary';

function setup() {
  lensRun.mockImplementation((spec: { domain: string; action: string; input?: Record<string, string>; inlineError?: boolean }) => {
    const name = spec.action; const params = spec.input || {};
    if (name === 'diary-page') {
      const date = params.date || '2026-12-23';
      const year = Number(date.slice(0, 4));
      const slots = [0, 1, 2, 3, 4].map((back) => ({
        year: year - back,
        date: `${year - back}${date.slice(4)}`,
        adjusted: false,
        entries: back === 1 ? [{
          id: 'e-old', title: '', body: 'TEST last year line', mood: null, tags: [], media: [],
          date: `${year - 1}${date.slice(4)}`, createdAt: '', updatedAt: '',
        }] : [],
      }));
      return Promise.resolve({ data: { ok: true, result: {
        date, timezone: 'America/New_York', slots,
        daysWrittenThisMonth: { written: 1, totalDays: 31, dates: [`${date.slice(0, 7)}-01`] },
        privacy: "Private to you. Stored on Concord's server, not encrypted.",
      } } });
    }
    if (name === 'entry-list') return Promise.resolve({ data: { ok: true, result: { entries: [], count: 0 } } });
    if (name === 'journal-list') return Promise.resolve({ data: { ok: true, result: { journals: [{ id: 'j1', name: 'Journal', color: '#6d93c4', entryCount: 0 }] } } });
    if (name === 'tags-list') return Promise.resolve({ data: { ok: true, result: { tags: [] } } });
    if (name === 'templates-list') return Promise.resolve({ data: { ok: true, result: { templates: [] } } });
    if (name === 'prompt-today') return Promise.resolve({ data: { ok: true, result: { prompt: 'What went well?' } } });
    if (name === 'lock-status') return Promise.resolve({ data: { ok: true, result: { locked: false, hint: null, note: 'Hide on this device only — this is not encryption.' } } });
    if (name === 'entry-create') return Promise.resolve({ data: { ok: true, result: { entry: { id: 'e-new' } } } });
    if (name === 'diary-import') return Promise.resolve({ data: { ok: true, result: { imported: 1, deduped: 0, rejected: [] } } });
    return Promise.resolve({ data: { ok: true, result: {} } });
  });
}
beforeEach(() => { lensRun.mockReset(); localStorage.clear(); });

describe('Five-Year Diary', () => {
  it('renders four rooms, five slots, blank years, privacy and no-streak copy', async () => {
    setup();
    const { findByText, getByRole, getByText, getAllByText, queryByText } = render(<FiveYearDiary />);
    expect(await findByText('TEST last year line')).toBeTruthy();
    for (const r of ['Today', 'Browse', 'Year', 'Settings']) expect(getByRole('button', { name: r })).toBeTruthy();
    expect(getAllByText('A blank line is fine — nothing is broken.').length).toBeGreaterThan(0);
    expect(getAllByText(/not encrypted/).length).toBeGreaterThan(0);
    expect(getByText(/1 of 31 days so far\. No streak to keep/)).toBeTruthy();
    expect(queryByText(/current streak|day streak|🔥/i)).toBeNull();
    expect(queryByText(/Lisbon|Mum|Lina|NO\. 132/)).toBeNull();
  });

  it('save sends entry-create for the page date and only then says Saved', async () => {
    setup();
    const { findByText, getByLabelText, getAllByRole } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.change(getByLabelText('Diary entry'), { target: { value: 'TEST today line' } });
    expect(await findByText(/Draft on this device — not saved yet/)).toBeTruthy();
    fireEvent.click(getAllByRole('button', { name: /Save entry/ })[0]);
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[0].action === 'entry-create')).toBe(true));
    const call = lensRun.mock.calls.find((c) => c[0].action === 'entry-create');
    expect(call[0].input.body).toBe('TEST today line');
    expect(call[0].input.today).toBe(call[0].input.date);
    // standing check: every diary call is inlineError (no raw-code shell toast)
    expect(lensRun.mock.calls.every((c) => c[0].inlineError === true && c[0].domain === 'daily')).toBe(true);
    expect(await findByText(/inked into the \d{4} slot/)).toBeTruthy();
  });

  it('a save the server flags for risk shows the crisis card, and the entry stays saved', async () => {
    setup();
    const base = lensRun.getMockImplementation();
    lensRun.mockImplementation((spec: { action?: string } | string, ...rest: unknown[]) =>
      typeof spec === 'object' && spec.action === 'entry-create'
        ? Promise.resolve({ data: { ok: true, result: { entry: { id: 'e-risk' }, riskFlag: true } } })
        : base(spec, ...rest));
    const { findByText, getByLabelText, getAllByRole, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    expect(queryByText(/988/)).toBeNull();
    fireEvent.change(getByLabelText('Diary entry'), { target: { value: 'TEST everything feels hopeless lately' } });
    fireEvent.click(getAllByRole('button', { name: /Save entry/ })[0]);
    expect((await findByText(/988 Suicide and Crisis Lifeline/))).toBeTruthy();
    expect(await findByText(/inked into the \d{4} slot/)).toBeTruthy();
  });

  it('a save without a risk flag shows no crisis card', async () => {
    setup();
    const { findByText, getByLabelText, getAllByRole, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.change(getByLabelText('Diary entry'), { target: { value: 'TEST a calm day' } });
    fireEvent.click(getAllByRole('button', { name: /Save entry/ })[0]);
    expect(await findByText(/inked into the \d{4} slot/)).toBeTruthy();
    expect(queryByText(/988 Suicide and Crisis Lifeline/)).toBeNull();
  });

  it('import goes through diaryRun inlineError like every diary call (AUDIT-1 P2-2)', async () => {
    setup();
    const { findByText, container } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    const input = container.querySelector('input[type="file"][accept*="json"]');
    expect(input).toBeTruthy();
    const file = new File([JSON.stringify({ entries: [{ body: 'TEST imported line', date: '2025-12-23' }] })], 'diary.json', { type: 'application/json' });
    fireEvent.change(input!, { target: { files: [file] } });
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[0]?.action === 'diary-import')).toBe(true));
    // No bare positional lensRun anywhere on this surface: every call is
    // the diaryRun spec object with inlineError, so a refused import can
    // never raw-toast a code.
    expect(lensRun.mock.calls.every((c) => typeof c[0] === 'object' && c[0].inlineError === true && c[0].domain === 'daily')).toBe(true);
    expect(await findByText(/Imported 1/)).toBeTruthy();
  });

  it('photo, audio and import pickers are labels around a focusable input, so the whole control opens them', async () => {
    setup();
    const { findByText, getByLabelText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    for (const name of ['Photo to add', 'Audio file to add', 'Diary JSON to import']) {
      const input = getByLabelText(name) as HTMLInputElement;
      const label = input.closest('label');
      expect(label, name).toBeTruthy();
      expect(input.className.split(/\s+/)).toContain('sr-only');
      expect(input.className.split(/\s+/)).not.toContain('hidden');
      const opened = vi.fn();
      input.addEventListener('click', opened);
      fireEvent.click(label!);
      expect(opened, name).toHaveBeenCalledTimes(1);
    }
  });

  it('delete asks in place and only the second press deletes; Keep cancels', async () => {
    setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const { findByText, getByRole, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    const deleted = () => lensRun.mock.calls.some((c) => c[0]?.action === 'entry-delete');
    fireEvent.click(getByRole('button', { name: /^Delete the entry from/ }));
    expect(await findByText(/Delete for good\? There is no undo\./)).toBeTruthy();
    expect(deleted()).toBe(false);
    fireEvent.click(getByRole('button', { name: 'Keep' }));
    expect(queryByText(/Delete for good/)).toBeNull();
    expect(deleted()).toBe(false);
    fireEvent.click(getByRole('button', { name: /^Delete the entry from/ }));
    fireEvent.click(getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted()).toBe(true));
    expect(lensRun.mock.calls.find((c) => c[0]?.action === 'entry-delete')[0].input.id).toBe('e-old');
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('To-do hands a diary line to Productivity and says Added only after the server confirms', async () => {
    setup();
    const base = lensRun.getMockImplementation();
    let release: (v: unknown) => void = () => {};
    lensRun.mockImplementation((spec: { domain?: string; action?: string }, ...rest: unknown[]) =>
      typeof spec === 'object' && spec.domain === 'productivity'
        ? new Promise((res) => { release = res; })
        : base(spec, ...rest));
    const { findByText, getByRole, getByLabelText, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.click(getByRole('button', { name: 'To-do' }));
    const input = getByLabelText('To-do for Productivity') as HTMLInputElement;
    expect(input.value).toBe('TEST last year line');
    fireEvent.change(input, { target: { value: 'TEST call the dentist' } });
    fireEvent.click(getByRole('button', { name: 'Add to-do' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[0]?.domain === 'productivity')).toBe(true));
    const call = lensRun.mock.calls.find((c) => c[0]?.domain === 'productivity')[0];
    expect(call.action).toBe('task-add');
    expect(call.inlineError).toBe(true);
    expect(call.input).toMatchObject({ content: 'TEST call the dentist', labels: ['from-diary'] });
    expect(queryByText(/Added to Productivity/)).toBeNull();
    release({ data: { ok: true, result: { task: { id: 'tsk_1' } } } });
    expect(await findByText(/Added to Productivity: “TEST call the dentist”/)).toBeTruthy();
    expect(getByRole('link', { name: 'Open Productivity' }).getAttribute('href')).toBe('/lenses/productivity');
  });

  it('a refused To-do shows words and no Added message', async () => {
    setup();
    const base = lensRun.getMockImplementation();
    lensRun.mockImplementation((spec: { domain?: string }, ...rest: unknown[]) =>
      typeof spec === 'object' && spec.domain === 'productivity'
        ? Promise.resolve({ data: { ok: false, error: 'handler_error', result: null } })
        : base(spec, ...rest));
    const { findByText, getByRole, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.click(getByRole('button', { name: 'To-do' }));
    fireEvent.click(getByRole('button', { name: 'Add to-do' }));
    expect(await findByText(/Could not add the to-do\. Your diary entry is unchanged\./)).toBeTruthy();
    expect(queryByText(/Added to Productivity/)).toBeNull();
    expect(queryByText(/handler_error/)).toBeNull();
  });

  it('settings states hide-on-device is not encryption', async () => {
    setup();
    const { findByText, getByRole, getByText, getAllByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.click(getByRole('button', { name: 'Settings' }));
    expect(await findByText('Privacy, plainly')).toBeTruthy();
    expect(getAllByText(/not encryption/).length).toBeGreaterThan(0);
    expect(getByText(/Deleting an entry really deletes it/)).toBeTruthy();
  });

  it('a raw error code refusal shows human words, never the code', async () => {
    setup();
    const base = lensRun.getMockImplementation();
    lensRun.mockImplementation((spec: { action: string }) =>
      spec.action === 'entry-create'
        ? Promise.resolve({ data: { ok: false, error: 'handler_error', result: null } })
        : base(spec));
    const { findByText, getByLabelText, getAllByRole, queryByText } = render(<FiveYearDiary />);
    await findByText('TEST last year line');
    fireEvent.change(getByLabelText('Diary entry'), { target: { value: 'TEST refused line' } });
    fireEvent.click(getAllByRole('button', { name: /Save entry/ })[0]);
    expect(await findByText(/Could not save\. Your draft is still on this device\./)).toBeTruthy();
    expect(queryByText(/handler_error/)).toBeNull();
  });
});

describe('Five-Year Diary attachment sources', () => {
  it('keeps uploads and https links, re-encoding the link', () => {
    expect(mediaSrc('/api/artifact/dtu_abc-123/stream')).toBe('/api/artifact/dtu_abc-123/stream');
    expect(mediaSrc('https://example.com/a photo.jpg?x=1')).toBe('https://example.com/a%20photo.jpg?x=1');
    expect(mediaSrc('https://example.com/already%20encoded.jpg')).toBe('https://example.com/already%20encoded.jpg');
  });
  it('renders nothing for any other scheme or path', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'http://example.com/x.jpg', '/api/artifact/../x/stream', 'https://%E0%A4%A', '']) {
      expect(mediaSrc(bad)).toBe('');
    }
  });
});
