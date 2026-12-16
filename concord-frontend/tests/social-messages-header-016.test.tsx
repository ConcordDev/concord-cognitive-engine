/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for FIX-social-016's header clause (Pair 3, Review 5 filing):
// the header read "Messages (2 unread)" over a messages surface
// reading "No conversations yet". Two breaks in this page: (1) it
// derived the current user from flat fields (/api/auth/me nests the
// user — { user: { id } }), so its conversations query never
// enabled; (2) it cast the route's rows (conversationId /
// otherUserId / lastMessage object) straight onto its own
// Conversation shape with no mapping, so nothing could render or
// open. The page now derives the id the way the Topbar does and
// maps the rows, resolving participant names from their profiles.
//
// Run: ./node_modules/.bin/vitest run tests/social-messages-header-016.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  api: {
    get: async (url: string) => {
      if (url === '/api/auth/me') return { data: { ok: true, user: { id: 'me-1', username: 'tester' } } };
      if (url === '/api/social/dm/conversations') {
        return {
          data: {
            ok: true,
            conversations: [
              { conversationId: 'me-1:other-2', otherUserId: 'other-2', lastMessage: { content: 'see you at the dig', fromUserId: 'other-2', createdAt: '2026-12-01T10:00:00Z' }, unreadCount: 2, messageCount: 3 },
            ],
          },
        };
      }
      if (url === '/api/social/profile/other-2') return { data: { ok: true, profile: { displayName: 'Mara Innkeeper', username: 'mara' } } };
      return { data: { ok: true } };
    },
    post: async () => ({ data: { ok: true } }),
  },
}));
vi.mock('@/lib/realtime/socket', () => ({ getSocket: () => null, subscribe: () => () => {} }));
vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => React.createElement('img', props) }));
vi.mock('framer-motion', () => {
  const cache: Record<string, unknown> = {};
  return {
    motion: new Proxy({}, {
      get: (_t, prop: string) => {
        if (!cache[prop]) cache[prop] = (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode);
        return cache[prop];
      },
    }),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

import MessagesPage from '@/app/messages/page';

describe('social-016 header clause — the messages surface loads its conversations', () => {
  it('renders the conversation with its resolved name, not "No conversations yet"', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MessagesPage /></QueryClientProvider>);
    expect(await screen.findByText('Mara Innkeeper')).toBeInTheDocument();
    expect(screen.getByText('see you at the dig')).toBeInTheDocument();
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
  });
});
