import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({
  withContentLicense: (input: Record<string, unknown>) => input,
}));

import { CalendarKeepMenu } from '@/components/calendar/CalendarKeepMenu';

const event = {
  id: 'evt_abc',
  title: 'Standup',
  start: '2026-10-04T17:00:00.000Z',
  end: '2026-10-04T18:00:00.000Z',
  location: 'Room 2',
};

beforeEach(() => {
  lensRunMock.mockReset();
});

describe('CalendarKeepMenu', () => {
  it('saves only after read-back, then sends that DTU to a private Timeline post', async () => {
    lensRunMock.mockImplementation(async (spec: { domain: string; name?: string; action?: string }) => {
      const action = spec.action || spec.name;
      if (spec.domain === 'dtu' && action === 'create') {
        return { data: { ok: true, result: { dtu: { id: 'dtu_9' } } } };
      }
      if (spec.domain === 'dtu' && action === 'get') {
        return { data: { ok: true, result: { dtu: { id: 'dtu_9' } } } };
      }
      if (spec.domain === 'timeline') {
        return { data: { ok: true, result: { post: { id: 'pst_9', privacy: 'private', citedDtuId: 'dtu_9' } } } };
      }
      if (spec.domain === 'thread') {
        return { data: { ok: true, result: { draft: { id: 'th_1', status: 'draft', citedDtuId: 'dtu_9' } } } };
      }
      return { data: { ok: false, result: null, error: 'unexpected' } };
    });
    render(<CalendarKeepMenu event={event} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save to your library' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved to your library.'));
    fireEvent.click(screen.getByRole('button', { name: 'Post to your Timeline' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Sent to your Timeline as a private post.'));
    expect(screen.getByRole('link', { name: 'Open Timeline post' })).toHaveAttribute('href', '/lenses/timeline?tab=feed');
    const sendCall = lensRunMock.mock.calls.map((c) => c[0]).find((spec) => spec.domain === 'timeline');
    expect(sendCall.input.citedDtuId).toBe('dtu_9');
    expect(sendCall.input.privacy).toBe('private');
    fireEvent.click(screen.getByRole('button', { name: 'Draft a post in Thread' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Drafted in Thread. Not posted.'));
    const draftCall = lensRunMock.mock.calls.map((c) => c[0]).find((spec) => spec.domain === 'thread');
    expect(draftCall.input.citedDtuId).toBe('dtu_9');
    expect(draftCall.action || draftCall.name).toBe('thread-draft');
    expect(screen.getByRole('link', { name: 'Open Thread draft' })).toHaveAttribute('href', '/lenses/thread');
  });

  it('does not say saved when the DTU cannot be read back', async () => {
    lensRunMock.mockImplementation(async (spec: { name?: string; action?: string }) => {
      const action = spec.action || spec.name;
      if (action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_missing' } } } };
      return { data: { ok: false, result: null, error: 'DTU not found' } };
    });
    render(<CalendarKeepMenu event={event} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save to your library' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/could not be read back/));
    expect(screen.getByRole('status').textContent).not.toMatch(/^Saved/);
    expect(screen.queryByRole('button', { name: 'Post to your Timeline' })).toBeNull();
  });
});
