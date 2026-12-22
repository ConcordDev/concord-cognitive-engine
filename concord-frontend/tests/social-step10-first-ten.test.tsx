// Dossier step 10: two privacy questions, saved through preferences, then the panel goes away.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
const post = vi.fn();
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: vi.fn() }, lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/social/PeopleToFollow', () => ({ PeopleToFollow: () => null }));
import { FirstTenMinutes } from '@/components/social/FirstTenMinutes';

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => { get.mockReset(); post.mockReset(); lensRun.mockReset(); });

describe('first ten minutes', () => {
  it('asks both questions and saves the answers', async () => {
    get.mockResolvedValue({ data: { onboardingDone: false } });
    lensRun.mockResolvedValue({ data: { ok: true, result: { subforums: [{ id: 's1', name: 'Open Mic', description: null, access: 'public', isMember: false }] } } });
    post.mockResolvedValue({ data: { ok: true } });
    wrap(<FirstTenMinutes currentUserId="u1" />);
    expect(await screen.findByText('Who can see your posts?')).toBeTruthy();
    expect(screen.getByText('Who can message you?')).toBeTruthy();
    fireEvent.click(screen.getByText('Only people I approve'));
    fireEvent.click(screen.getByText('Nobody'));
    fireEvent.click(await screen.findByText('Join'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('forum', 'subforum-join', { id: 's1' }));
    fireEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/social/preferences', { privateAccount: true, dmPolicy: 'nobody', onboardingDone: true }));
  });
  it('shows nothing for an account that is already set up', async () => {
    get.mockResolvedValue({ data: { onboardingDone: true } });
    const { container } = wrap(<FirstTenMinutes currentUserId="u1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});
