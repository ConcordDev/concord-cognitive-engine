/**
 * Bounties: a notice can be saved as a private draft before deciding who sees it,
 * reopened, deleted, and is cleared once posted. New notices default to signed-in members.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

type Call = { action: string; input: Record<string, unknown> };
const calls: Call[] = [];
let store: { id: string; savedAt: string; form: Record<string, string> }[] = [];
const lensRun = vi.fn(async ({ action, input }: Call) => {
  calls.push({ action, input });
  if (action === 'board-drafts') return { data: { ok: true, result: { drafts: store } } };
  if (action === 'board-draft-save') { const d = { id: (input.draftId as string) || 'drf_1', savedAt: '2026-12-26T00:00:00Z', form: { title: String(input.title), brief: String(input.brief) } }; store = [d]; return { data: { ok: true, result: { draft: d } } }; }
  if (action === 'board-draft-delete') { store = []; return { data: { ok: true, result: { deleted: input.draftId } } }; }
  if (action === 'board-create') return { data: { ok: true, result: { commission: { id: 'com_9' } } } };
  return { data: { ok: false, error: 'unexpected' } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (a: Call) => lensRun(a), api: { get: vi.fn(), post: vi.fn() } }));

import PostRoom from '@/components/bounties/board/PostRoom';

const w = { signedIn: true, kinds: { design: 'Design', other: 'Something else' }, levels: { anyone: 'No experience needed' }, sizes: { day: 'About a day' } } as never;
const act = async (fn: () => Promise<string | void>) => { await fn(); return true; };

describe('Bounties drafts', () => {
  beforeEach(() => { calls.length = 0; store = []; });

  it('saves a private draft, reopens it, and clears it once posted', async () => {
    const open = vi.fn();
    render(<PostRoom w={w} act={act} busy={false} open={open} at={null} go={vi.fn()} post={vi.fn()} draft={null} />);
    expect((screen.getByRole('combobox', { name: /Who can see it/ }) as HTMLSelectElement).value).toBe('members');
    fireEvent.change(screen.getByPlaceholderText('A poster for the spring fair'), { target: { value: 'Sign for the shop' } });
    fireEvent.change(screen.getByPlaceholderText(/What it is for, what good looks like/), { target: { value: 'Still deciding who should see this.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByRole('region', { name: 'Your drafts' })).toBeInTheDocument();
    expect(screen.getByText('Sign for the shop')).toBeInTheDocument();
    expect(calls.find((c) => c.action === 'board-draft-save')?.input.draftId).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft again' }));
    await waitFor(() => expect(calls.filter((c) => c.action === 'board-draft-save').at(-1)?.input.draftId).toBe('drf_1'));
    fireEvent.click(screen.getByRole('button', { name: 'Post it' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('com_9'));
    expect(calls.some((c) => c.action === 'board-draft-delete' && c.input.draftId === 'drf_1')).toBe(true);
  });

  it('opens and deletes a saved draft', async () => {
    store = [{ id: 'drf_2', savedAt: '2026-12-25T00:00:00Z', form: { title: 'Old idea', brief: 'Something from yesterday.' } }];
    render(<PostRoom w={w} act={act} busy={false} open={vi.fn()} at={null} go={vi.fn()} post={vi.fn()} draft={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open the draft Old idea' }));
    expect((screen.getByPlaceholderText('A poster for the spring fair') as HTMLInputElement).value).toBe('Old idea');
    fireEvent.click(screen.getByRole('button', { name: 'Delete the draft Old idea' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Your drafts' })).toBeNull());
    // The open draft was deleted, so the form no longer holds it to post by mistake.
    expect((screen.getByPlaceholderText('A poster for the spring fair') as HTMLInputElement).value).toBe('');
  });
});
