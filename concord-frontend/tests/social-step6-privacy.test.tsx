// Dossier step 6: private account switch, notification types in words,
// follow-request Approve/Decline, no streak chip in the Social header.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: vi.fn() } }));
vi.mock('@/lib/realtime/socket', () => ({ getSocket: () => null, subscribe: () => () => {}, SocketEvent: {} }));

import { SocialPreferencesForm } from '@/components/social/SocialPreferencesForm';
import { NotificationCenter } from '@/components/social/NotificationCenter';

beforeEach(() => { get.mockReset(); post.mockReset(); });

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('preferences', () => {
  it('loads what is saved, offers Private account, and names each notification in words', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/api/social/preferences') return { data: { ok: true, dmPolicy: 'followers', privateAccount: true, notificationTypes: { like: false } } };
      return { data: { topics: [] } };
    });
    post.mockResolvedValue({ data: { ok: true } });
    wrap(<SocialPreferencesForm />);
    const box = await screen.findByLabelText('Private account');
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(true));
    expect((screen.getByLabelText('Who can message me') as HTMLSelectElement).value).toBe('followers');
    expect(screen.getByText('Someone replies to me')).toBeTruthy();
    expect((screen.getByLabelText('Someone likes my post') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByText('Save settings'));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].privateAccount).toBe(true);
  });
});

describe('follow requests', () => {
  it('Approve answers the request', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/api/social/notifications') {
        return { data: { ok: true, notifications: [{ id: 'n1', type: 'follow_request', actorId: 'bob', actorName: 'Bob', message: 'asked to follow you', read: false, createdAt: '2026-12-18T10:00:00Z' }] } };
      }
      return { data: { notifications: [] } };
    });
    post.mockResolvedValue({ data: { ok: true } });
    wrap(<NotificationCenter userId="alice" mode="panel" />);
    fireEvent.click(await screen.findByText('Approve'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/social/follow-requests/bob/approve', {}));
    expect(await screen.findByText('Approved')).toBeTruthy();
  });
});

describe('header', () => {
  it('has no empty streak chip', () => {
    const src = readFileSync('app/lenses/social/page.tsx', 'utf8');
    expect(src).not.toMatch(/<StreakIndicator/);
  });
});

describe('follow button on a private account', () => {
  it('shows Requested, not Following', async () => {
    const { FollowButton } = await import('@/components/social/FollowButton');
    get.mockResolvedValue({ data: { following: [] } });
    post.mockResolvedValue({ data: { ok: true, pending: true } });
    wrap(<FollowButton targetUserId="alice" currentUserId="bob" />);
    fireEvent.click(await screen.findByText('Follow'));
    expect(await screen.findByText('Requested')).toBeTruthy();
  });
});
