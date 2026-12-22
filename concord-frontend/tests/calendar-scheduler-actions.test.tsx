/**
 * Scheduler panel: blocking a proposal, saving, sending, publishing and asking
 * for a plan. Each reports the real outcome, never a success it was not given.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({ macros: {} as Record<string, unknown>, macroCalls: [] as [string, unknown][], lens: vi.fn(), post: vi.fn() }));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: () => {} }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));
vi.mock('@/lib/api/client', () => ({
  api: { post: h.post, delete: vi.fn() },
  lensRun: h.lens,
  apiHelpers: { lens: { runDomain: vi.fn(async (_d: string, action: string, o: { input: unknown }) => { h.macroCalls.push([action, o.input]); return { data: h.macros[action] ?? { ok: true, result: {} } }; }) } },
}));
import { CalendarActionPanel } from '@/components/calendar/CalendarActionPanel';

const P = { taskId: 't1', title: 'Write report', priority: 'high', estimateMin: 30, proposedStart: '2026-12-22T14:00:00Z', proposedEnd: '2026-12-22T14:30:00Z' };
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));

beforeEach(() => {
  h.macroCalls.length = 0; h.lens.mockReset(); h.post.mockReset();
  h.macros = {
    'events-list': { ok: true, result: { events: [{ id: 'e1', title: 'Alpha', start: P.proposedStart, end: P.proposedEnd }] } },
    'tasks-list': { ok: true, result: { tasks: [{ status: 'todo' }] } },
    'ai-auto-schedule': { ok: true, result: { day: '2026-12-22', proposals: [P], scheduledCount: 1, unscheduledCount: 0 } },
  };
});

describe('scheduler panel', () => {
  it('marks a proposal blocked only once the server blocked it', async () => {
    render(<CalendarActionPanel />);
    await click(/Optimize/);
    h.macros['tasks-time-block'] = { ok: false, error: 'slot taken' };
    await click('Block');
    expect(await screen.findByText('slot taken')).toBeInTheDocument();
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
    h.macros['tasks-time-block'] = { ok: true, result: {} };
    await click('Block');
    expect(await screen.findByText('Blocked')).toBeInTheDocument();
    expect(h.macroCalls.filter(([a]) => a === 'tasks-time-block')[1][1]).toEqual({ taskId: 't1', start: P.proposedStart });
  });

  it('says why the calendar did not load', async () => {
    h.macros['events-list'] = { ok: false, error: 'store offline' };
    render(<CalendarActionPanel />);
    expect(await screen.findByText('store offline')).toBeInTheDocument();
  });

  it('downloads the exported file', async () => {
    h.macros['ical-export'] = { ok: true, result: { ics: 'BEGIN:VCALENDAR', eventCount: 1, contentType: 'text/calendar' } };
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    render(<CalendarActionPanel />);
    await screen.findByText(/1 real events/);
    await click(/ICS.*Export/);
    fireEvent.click((await screen.findByText(/ICS · 1 events/)).parentElement!.querySelector('button')!);
    expect(names[0]).toMatch(/^concord-\d{4}-\d{2}-\d{2}\.ics$/);
    spy.mockRestore();
  });

  it('keeps a plan private when saved, and reports a save with no id as a failure', async () => {
    render(<CalendarActionPanel />);
    h.lens.mockResolvedValueOnce({ data: { ok: true, result: {} } });
    await click(/^Mint/);
    expect(await screen.findByText('No DTU id.')).toBeInTheDocument();
    h.lens.mockResolvedValueOnce({ data: { ok: true, result: { dtu: { id: 'dtu_12345678' } } } });
    await click(/^Mint/);
    expect(await screen.findByRole('button', { name: /^Saved/ })).toBeInTheDocument();
    expect(h.lens.mock.calls[1][0].input.meta).toMatchObject({ visibility: 'private', consent: { allowCitations: false } });
  });

  it('sends the plan to a named person, keeping the name when sending fails', async () => {
    render(<CalendarActionPanel />);
    await click(/^DM/);
    expect(await screen.findByText('Recipient required.')).toBeInTheDocument();
    const to = screen.getByRole('textbox');
    fireEvent.change(to, { target: { value: ' sam ' } });
    h.post.mockResolvedValueOnce({ data: { ok: false, error: 'not friends' } });
    await click(/^DM/);
    expect(await screen.findByText('not friends')).toBeInTheDocument();
    expect(to).toHaveValue(' sam ');
    h.post.mockResolvedValueOnce({ data: { ok: true, message: { id: 'm1' } } });
    await click(/^DM/);
    await waitFor(() => expect(to).toHaveValue(''));
    expect(h.post.mock.calls[1]).toEqual(['/api/social/dm', expect.objectContaining({ toUserId: 'sam' })]);
  });

  it('publishes only a plan that exists, and not when the publish step is refused', async () => {
    render(<CalendarActionPanel />);
    await click(/^Publish/);
    expect(await screen.findByText('Run optimize first.')).toBeInTheDocument();
    await click(/Optimize/);
    await screen.findByText(/Task placement/);
    h.lens.mockResolvedValue({ data: { ok: true, result: { dtu: { id: 'dtu_12345678' } } } });
    h.post.mockResolvedValueOnce({ data: { ok: false, error: 'needs review' } });
    await click(/^Publish/);
    expect(await screen.findByText('needs review')).toBeInTheDocument();
    h.post.mockResolvedValueOnce({ data: { ok: true } });
    await click(/^Publish/);
    expect(await screen.findByRole('button', { name: /^Published/ })).toBeInTheDocument();
  });

  it('shows the plan the agent wrote', async () => {
    h.lens.mockResolvedValue({ data: { ok: true, result: { answer: 'Move Alpha to noon.' } } });
    render(<CalendarActionPanel />);
    await click(/^Plan/);
    expect(await screen.findByText('Move Alpha to noon.')).toBeInTheDocument();
  });
});
