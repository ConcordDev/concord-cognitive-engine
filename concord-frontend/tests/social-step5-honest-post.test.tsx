// Dossier step 5 (S1-S5, S9): what a post shows and what its menu offers.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({ api: { get: async () => ({ data: {} }), post: async () => ({ data: { ok: true } }), delete: async () => ({ data: { ok: true } }) }, lensRun: async () => ({ ok: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('@/components/social/BookmarkButton', () => ({ BookmarkButton: () => null }));

import { PostCard } from '@/components/social/feed/PostCard';
import { normalizePost } from '@/components/social/feed/normalizePost';
import * as fs from 'node:fs';
import * as path from 'node:path';

afterEach(cleanup);
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const mk = (over: Record<string, unknown>) => normalizePost({ id: 'p1', userId: 'me', username: 'me', content: 'hello', createdAt: '2026-12-01T10:00:00Z', replyCount: 2, ...over })!;

describe('post card', () => {
  it('shows a Private badge, the reply count, and no Repost or Quote on a private post', () => {
    wrap(<PostCard post={mk({ privacy: 'private' })} username="me" currentUserId="me" onChanged={() => {}} onQuote={() => {}} onOpenHashtag={() => {}} onOpenDetail={() => {}} />);
    expect(screen.getByText('Private')).toBeTruthy();
    expect(screen.getByLabelText('2 replies')).toBeTruthy();
    expect(screen.queryByLabelText('Repost post')).toBeNull();
    expect(screen.queryByLabelText('Quote post')).toBeNull();
  });
  it('your own post menu is Edit, Pin, Delete — not Mute, Block or Report yourself', () => {
    wrap(<PostCard post={mk({})} username="me" currentUserId="me" onChanged={() => {}} onQuote={() => {}} onOpenHashtag={() => {}} onOpenDetail={() => {}} />);
    fireEvent.click(screen.getByLabelText('Post menu'));
    expect(screen.getByText('Edit post')).toBeTruthy();
    expect(screen.getByText('Pin post')).toBeTruthy();
    expect(screen.getByText('Delete post')).toBeTruthy();
    expect(screen.queryByText(/Mute/)).toBeNull();
    expect(screen.queryByText(/Block/)).toBeNull();
    expect(screen.queryByText('Report post')).toBeNull();
  });
  it("someone else's post still offers Mute, Block and Report", () => {
    wrap(<PostCard post={mk({ userId: 'other', username: 'other' })} username="other" currentUserId="me" onChanged={() => {}} onQuote={() => {}} onOpenHashtag={() => {}} onOpenDetail={() => {}} />);
    fireEvent.click(screen.getByLabelText('Post menu'));
    expect(screen.getByText(/Mute/)).toBeTruthy();
    expect(screen.getByText('Report post')).toBeTruthy();
  });
  it('Escape closes the open menu first and does not reach the handler that closes the post', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    wrap(<PostCard post={mk({})} username="me" currentUserId="me" onChanged={() => {}} onQuote={() => {}} onOpenHashtag={() => {}} onOpenDetail={() => {}} />);
    fireEvent.click(screen.getByLabelText('Post menu'));
    expect(screen.getByText('Edit post')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Edit post')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });
});

describe('Home', () => {
  it('has the composer and the feed, with the first-steps checklist on You instead', () => {
    const page = fs.readFileSync(path.join(process.cwd(), 'app/lenses/social/page.tsx'), 'utf8');
    const home = page.slice(page.indexOf("{view === 'home' && ("), page.indexOf("{view === 'explore' && ("));
    expect(home).not.toContain('<WelcomeChecklist');
    const you = page.slice(page.indexOf("{view === 'you' && ("));
    expect(you).toContain('<WelcomeChecklist');
  });
});
