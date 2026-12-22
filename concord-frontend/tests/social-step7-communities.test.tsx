// Dossier step 7: one community system — access choice, Join/Leave, members by name.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: vi.fn(), post: vi.fn() } }));
import { FmCommunitiesPanel } from '@/components/forum/FmCommunitiesPanel';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'sf1', slug: 'club', name: 'Club', description: 'Hello', icon: '💬', rules: [], moderators: ['Olive'],
  topicCount: 0, memberCount: 1, authorId: 'owner', access: 'invite', authorName: 'Olive', isMember: false, isInvited: false, canManage: false, ...over,
});

beforeEach(() => lensRun.mockReset());

describe('communities', () => {
  it('shows the access label, the author by name, and creates with the chosen access', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) => {
      if (name === 'subforum-list') return { data: { ok: true, result: { subforums: [row()] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<FmCommunitiesPanel onChange={() => {}} viewerId="ben" />);
    expect((await screen.findAllByText('Invite-only')).length).toBeGreaterThan(1);
    expect(screen.getByText(/by Olive/)).toBeTruthy();
    // invite-only and not invited: no Join button
    expect(screen.queryByText('Join')).toBeNull();
    fireEvent.change(screen.getByLabelText('Community name'), { target: { value: 'Quiet' } });
    fireEvent.click(screen.getByLabelText(/Private/));
    fireEvent.click(screen.getByText('Create community'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('forum', 'subforum-create', expect.objectContaining({ access: 'private', name: 'Quiet' })));
  });
  it('a public community can be joined', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) => {
      if (name === 'subforum-list') return { data: { ok: true, result: { subforums: [row({ access: 'public' })] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<FmCommunitiesPanel onChange={() => {}} viewerId="ben" />);
    fireEvent.click(await screen.findByText('Join'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('forum', 'subforum-join', { id: 'sf1' }));
  });
  it('the social page mounts one community system', () => {
    const src = readFileSync('app/lenses/social/page.tsx', 'utf8');
    expect(src).not.toMatch(/<SocialGroups/);
  });
});
