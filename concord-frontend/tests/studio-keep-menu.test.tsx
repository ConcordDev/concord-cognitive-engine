import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { StudioKeepMenu } from '@/components/studio/StudioKeepMenu';
import type { StudioProject } from '@/components/studio/studioProjectReport';

const project: StudioProject = {
  id: 'proj_1',
  name: 'Proof Track',
  bpm: 128,
  timeSignature: '4/4',
  tracks: [{ id: 'trk_1', name: 'Lead', kind: 'synth', volume: 0.8, muted: false }],
};

const save = () => screen.getByRole('button', { name: /Save project as a card/i });
const draft = () => screen.getByRole('button', { name: /Draft in Thread/i });

function mockStudioGet() {
  return { data: { ok: true, result: { project } } };
}

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (domain: string, action: string) => {
    if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
    if (domain === 'studio' && action === 'project-get') return mockStudioGet();
    return { data: { ok: true, result: {} } };
  });
});

describe('studio project handoff', () => {
  it('will not draft before the project is saved', () => {
    render(<StudioKeepMenu project={project} />);
    expect(draft()).toBeDisabled();
  });

  it('saves, reads back, then drafts citing that exact DTU', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'studio' && action === 'project-get') return mockStudioGet();
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_a1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_a1' } } } };
      if (domain === 'thread' && action === 'thread-draft') {
        return { data: { ok: true, result: { draft: { id: 'th_1', status: 'draft', citedDtuId: 'dtu_a1' } } } };
      }
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Saved as a private card in your Binder\./)).toBeTruthy());
    expect(save()).not.toHaveTextContent('Saving');

    fireEvent.click(draft());
    await waitFor(() => expect(screen.getByText(/Drafted in Thread as th_1, citing dtu_a1\. Not posted\./)).toBeTruthy());

    const draftCall = lensRunMock.mock.calls.find((c) => c[0] === 'thread' && c[1] === 'thread-draft');
    expect((draftCall?.[2] as Record<string, unknown>).citedDtuId).toBe('dtu_a1');
    expect(String((draftCall?.[2] as Record<string, unknown>).content)).toContain('Proof Track');
  });

  it('does not claim a save when the durable project-get misses', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'studio' && action === 'project-get') {
        return { data: { ok: false, result: null, error: 'not found' } };
      }
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/no durable project/i)).toBeTruthy());
    expect(save()).not.toHaveTextContent('Saving');
    expect(draft()).toBeDisabled();
  });

  it('clears Saving when dtu.create throws', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'studio' && action === 'project-get') return mockStudioGet();
      if (domain === 'dtu' && action === 'create') throw new Error('network down');
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Not saved\. network down/)).toBeTruthy());
    expect(save()).not.toHaveTextContent('Saving');
  });

  it('does not claim a save when the read-back fails', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'studio' && action === 'project-get') return mockStudioGet();
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_a1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_other' } } } };
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/read-back did not return it/)).toBeTruthy());
    expect(draft()).toBeDisabled();
  });

  it('does not claim a save when the store refuses', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'studio' && action === 'project-get') return mockStudioGet();
      if (domain === 'dtu' && action === 'create') return { data: { ok: false, error: 'quota exceeded' } };
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Not saved\. quota exceeded/)).toBeTruthy());
    expect(draft()).toBeDisabled();
  });

  it('renders nothing when there is no honest sentence', () => {
    const { container } = render(<StudioKeepMenu project={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows already-drafted when Thread already cites this DTU', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [{ id: 'th_9' }] } } };
      if (domain === 'thread' && action === 'draft-detail') {
        return { data: { ok: true, result: { draft: { id: 'th_9', status: 'draft', citedDtuId: 'dtu_a1' } } } };
      }
      if (domain === 'studio' && action === 'project-get') return mockStudioGet();
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_a1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_a1' } } } };
      return { data: { ok: true, result: {} } };
    });

    render(<StudioKeepMenu project={project} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Saved as a private card in your Binder\./)).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('button', { name: /Drafted/i })).toBeDisabled());
    expect(screen.getByText(/Drafted in Thread as th_9/)).toBeTruthy();
  });
});