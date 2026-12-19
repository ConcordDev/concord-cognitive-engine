import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: (...a: unknown[]) => apiGet(...a), post: vi.fn(async () => ({ data: { ok: true } })) },
  lensRun: vi.fn(async (...a: unknown[]) => {
    const name = typeof a[0] === 'string' ? a[1] : (a[0] as { action: string }).action;
    if (name === 'channels-list') {
      return { data: { ok: true, result: { channels: [
        { id: 'c1', name: 'general', kind: 'channel', unread: 0, lastTs: '2026-12-01T10:00:00Z', lastPreview: 'welcome' },
        { id: 'c2', name: 'launch', kind: 'channel', unread: 3, lastTs: '2026-11-01T10:00:00Z', lastPreview: 'plan' },
      ] } } };
    }
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/hooks/useSmartPolling', () => ({ useSmartPolling: () => {} }));
vi.mock('@/components/message/RecipientSearchInput', () => ({ RecipientSearchInput: () => <input aria-label="Recipient" /> }));
vi.mock("@/components/message/MessageStream", () => ({ MessageStream: ({ onBack }: { onBack?: () => void }) => <div>stream<button onClick={onBack}>Back to conversations</button></div> }));
vi.mock('@/components/message/ThreadPane', () => ({ ThreadPane: () => null }));
vi.mock('@/components/message/SidePanels', () => ({ ActivityFeed: () => null, ScheduledList: () => null, SnoozedList: () => null }));
vi.mock('@/components/message/HuddlePanel', () => ({ HuddlePanel: () => null }));
vi.mock('@/components/message/FilesPanel', () => ({ FilesPanel: () => null }));
vi.mock('@/components/message/IntegrationsPanel', () => ({ IntegrationsPanel: () => null }));
vi.mock('@/components/message/NotificationPrefsPanel', () => ({ NotificationPrefsPanel: () => null }));
vi.mock('@/components/message/DirectoryPanel', () => ({ DirectoryPanel: () => null }));

import { TubeDesk } from '@/components/message/tube/TubeDesk';

beforeEach(() => {
  apiGet.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('/dm/conversations')) {
      return { data: { conversations: [{ id: 'a:b', otherUserId: 'u2', otherDisplayName: 'Dana', otherHandle: 'dana', lastMessage: { content: 'see you at 5', createdAt: '2026-12-10T10:00:00Z' }, unreadCount: 0 }] } };
    }
    return { data: { requests: [] } };
  });
});

describe('Messages desk (step 12)', () => {
  it('one list holds people and channels, unread first, by name', async () => {
    render(<TubeDesk />);
    await screen.findByText('Dana');
    const rows = screen.getAllByRole('button', { name: /./ }).filter((b) => b.classList.contains('tube-row'));
    expect(rows[0].textContent).toContain('#launch'); // 3 unread comes first
    expect(rows.map((r) => r.textContent).join(' ')).toContain('Dana');
    expect(screen.getByTestId('privacy-line').textContent).toMatch(/not end-to-end encrypted/);
  });
  it('New opens a labelled form and Escape closes it', async () => {
    render(<TubeDesk />);
    await screen.findByText('Dana');
    fireEvent.click(screen.getByRole('button', { name: /New/ }));
    expect(screen.getByRole('dialog', { name: 'New conversation' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New conversation' })).toBeNull());
  });
  it('a conversation opens on click and the phone pane flips to the chat', async () => {
    const { container } = render(<TubeDesk />);
    await screen.findByText('Dana');
    expect(container.querySelector('.tube')?.getAttribute('data-pane')).toBe('list');
    fireEvent.click(screen.getByText('#general'));
    expect(container.querySelector('.tube')?.getAttribute('data-pane')).toBe('chat');
    expect(await screen.findByText('stream')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }));
    expect(container.querySelector('.tube')?.getAttribute('data-pane')).toBe('list');
  });
});
