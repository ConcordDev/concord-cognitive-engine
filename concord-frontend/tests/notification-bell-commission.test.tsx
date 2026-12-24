/** The bell: its count, and where pressing a message takes you. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const push = vi.fn(), get = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(async () => ({ data: { ok: true } })) } }));
vi.mock('@/lib/realtime/socket', () => ({ getSocket: () => null, subscribe: () => () => {} }));
import { NotificationBell } from '@/components/social/NotificationBell';

const item = (type: string, targetId: string, message: string) => ({ id: `n-${targetId}`, type, targetId, message, actorId: 'u2', actorName: 'Tom', actorAvatar: null, read: false, createdAt: new Date().toISOString() });
beforeEach(() => {
  push.mockReset();
  get.mockImplementation(async (url: string) => (url.endsWith('/social/notifications/count') ? { data: { count: 2 } } : url.endsWith('/social/notifications') ? { data: { notifications: [item('commission', 'com 1', 'picked up “Poster”.'), item('envelope', 'e1', 'asked you to be a keeper of their envelope.'), item('comment', 'dtu-9', 'commented on your post')] } } : { data: { unread: 0, notifications: [] } }));
});
const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NotificationBell userId="u1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Notifications (2 unread)' }));
};

describe('the notification bell', () => {
  it('opens a commission on the Commission Board', async () => {
    await open();
    fireEvent.click(await screen.findByText(/picked up “Poster”/));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/lenses/bounties?commission=com%201'));
  });
  it('opens Death Insurance for an envelope', async () => {
    await open();
    fireEvent.click(await screen.findByText(/asked you to be a keeper/));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/lenses/death-insurance'));
  });
  it('still opens everything else where it did', async () => {
    await open();
    fireEvent.click(await screen.findByText(/commented on your post/));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/lenses/all?dtu=dtu-9'));
  });
  it('closes on Escape', async () => {
    await open();
    await screen.findByText(/picked up “Poster”/);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Notifications/ }).getAttribute('aria-expanded')).toBe('false'));
  });
});
