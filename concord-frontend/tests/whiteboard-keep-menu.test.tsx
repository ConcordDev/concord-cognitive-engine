import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { WhiteboardKeepMenu } from '@/components/whiteboard/WhiteboardKeepMenu';
import type { WhiteboardBoard } from '@/components/whiteboard/whiteboardReport';

const board: WhiteboardBoard = {
  id: 'board_1',
  title: 'Proof Board',
  elements: [
    { type: 'rectangle', x: 10, y: 10, width: 100, height: 60, text: 'Proof card' },
  ],
};

const save = () => screen.getByRole('button', { name: /Save board as a card/i });
const draft = () => screen.getByRole('button', { name: /Draft in Thread/i });

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (domain: string, action: string) => {
    if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('whiteboard board handoff', () => {
  it('will not draft before the board is saved', () => {
    render(<WhiteboardKeepMenu board={board} />);
    expect(draft()).toBeDisabled();
  });

  it('saves, reads back, then drafts citing that exact DTU', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_w1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_w1' } } } };
      if (domain === 'thread' && action === 'thread-draft') {
        return { data: { ok: true, result: { draft: { id: 'th_1', status: 'draft', citedDtuId: 'dtu_w1' } } } };
      }
      return { data: { ok: true, result: {} } };
    });

    render(<WhiteboardKeepMenu board={board} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Kept as private DTU dtu_w1 · v1\. Nothing was published\./)).toBeTruthy());

    fireEvent.click(draft());
    await waitFor(() => expect(screen.getByText(/Drafted in Thread as th_1, citing dtu_w1\. Not posted\./)).toBeTruthy());

    const createCall = lensRunMock.mock.calls.find((c) => c[0] === 'dtu' && c[1] === 'create');
    const createdInput = createCall?.[2] as { skipAutoTag?: boolean; meta?: { skipAutoTag?: boolean } };
    expect(createdInput.skipAutoTag).toBe(true);
    expect(createdInput.meta?.skipAutoTag).toBe(true);
    const draftCall = lensRunMock.mock.calls.find((c) => c[0] === 'thread' && c[1] === 'thread-draft');
    expect((draftCall?.[2] as Record<string, unknown>).citedDtuId).toBe('dtu_w1');
    expect(String((draftCall?.[2] as Record<string, unknown>).content)).toContain('Proof Board');
  });

  it('does not claim a save when the read-back fails', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_w1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_other' } } } };
      return { data: { ok: true, result: {} } };
    });

    render(<WhiteboardKeepMenu board={board} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/read-back did not return it/)).toBeTruthy());
    expect(draft()).toBeDisabled();
  });

  it('does not claim a save when the store refuses', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [] } } };
      if (domain === 'dtu' && action === 'create') return { data: { ok: false, error: 'quota exceeded' } };
      return { data: { ok: true, result: {} } };
    });

    render(<WhiteboardKeepMenu board={board} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Not saved\. quota exceeded/)).toBeTruthy());
    expect(draft()).toBeDisabled();
  });

  it('renders nothing when there is no honest sentence', () => {
    const { container } = render(<WhiteboardKeepMenu board={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when the board has no title', () => {
    const { container } = render(<WhiteboardKeepMenu board={{ id: 'board_1', title: '' }} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows already-drafted when Thread already cites this DTU', async () => {
    lensRunMock.mockImplementation(async (domain: string, action: string) => {
      if (domain === 'thread' && action === 'draft-list') return { data: { ok: true, result: { drafts: [{ id: 'th_9' }] } } };
      if (domain === 'thread' && action === 'draft-detail') {
        return { data: { ok: true, result: { draft: { id: 'th_9', status: 'draft', citedDtuId: 'dtu_w1' } } } };
      }
      if (domain === 'dtu' && action === 'create') return { data: { ok: true, result: { dtu: { id: 'dtu_w1' } } } };
      if (domain === 'dtu' && action === 'get') return { data: { ok: true, result: { dtu: { id: 'dtu_w1' } } } };
      return { data: { ok: true, result: {} } };
    });

    render(<WhiteboardKeepMenu board={board} />);
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByText(/Kept as private DTU dtu_w1 · v1\. Nothing was published\./)).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('button', { name: /Drafted/i })).toBeDisabled());
    expect(screen.getByText(/Drafted in Thread as th_9/)).toBeTruthy();
  });
});