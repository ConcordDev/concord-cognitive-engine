// EmergentEventFeed — rendered behaviour (not a source-text scan).
// Drives the real component through a fake realtime socket: kingdom
// abdication/dissolution beats reach the feed, ambient bursts batch into
// one "×N" row, crisis beats are marked critical and never batch, pause
// stops intake, channel chips filter, and Clear empties the feed.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const handlers = new Map<string, (payload: unknown) => void>();

vi.mock('@/lib/realtime/socket', () => ({
  subscribe: (name: string, fn: (payload: unknown) => void) => {
    handlers.set(name, fn);
    return () => handlers.delete(name);
  },
}));

import { EmergentEventFeed } from '@/components/world/EmergentEventFeed';

function emit(name: string, payload: unknown) {
  const fn = handlers.get(name);
  if (!fn) throw new Error(`not subscribed: ${name}`);
  act(() => fn(payload));
}

function expand() {
  fireEvent.click(screen.getByText('Emergent feed'));
}

describe('EmergentEventFeed (rendered)', () => {
  beforeEach(() => handlers.clear());

  it('subscribes to the kingdom abdication and dissolution beats', () => {
    render(<EmergentEventFeed />);
    expect(handlers.has('kingdom:abdicated')).toBe(true);
    expect(handlers.has('kingdom:dissolved')).toBe(true);
  });

  it('an abdication shows on the world channel with its detail line', () => {
    render(<EmergentEventFeed />);
    expand();
    expect(screen.getByText('Watching for world events…')).toBeTruthy();
    emit('kingdom:abdicated', { title: 'Queen Ilse', worldId: 'concordia-hub' });
    expect(screen.getByText('Ruler abdicated')).toBeTruthy();
    expect(screen.getByText('Queen Ilse · concordia-hub')).toBeTruthy();
  });

  it('a dissolution is a world beat (3b3e1fd22c): not critical, a repeat batches', () => {
    render(<EmergentEventFeed />);
    expand();
    emit('kingdom:dissolved', { message: 'The Vale crown is no more' });
    emit('kingdom:dissolved', { message: 'The Vale crown is no more' });
    expect(screen.getByText('Kingdom dissolved ×2')).toBeTruthy();
    expect(screen.queryAllByText('!')).toHaveLength(0);
    expect(screen.getByText('The Vale crown is no more')).toBeTruthy();
  });

  it('a burst of the same ambient beat batches into one ×N row', () => {
    render(<EmergentEventFeed />);
    expand();
    emit('kingdom:abdicated', { title: 'A' });
    emit('kingdom:abdicated', { title: 'B' });
    emit('kingdom:abdicated', { title: 'C' });
    expect(screen.getByText('Ruler abdicated ×3')).toBeTruthy();
    expect(screen.getByText('C')).toBeTruthy();
  });

  it('pause stops intake; a channel chip filters; Clear empties', () => {
    render(<EmergentEventFeed />);
    expand();
    fireEvent.click(screen.getByTitle('Pause'));
    emit('kingdom:abdicated', { title: 'ignored' });
    expect(screen.queryByText('Ruler abdicated')).toBeNull();
    fireEvent.click(screen.getByTitle('Resume'));

    emit('kingdom:abdicated', { title: 'Kept' });
    expect(screen.getByText('Ruler abdicated')).toBeTruthy();
    fireEvent.click(screen.getByText('world')); // hide the world channel
    expect(screen.queryByText('Ruler abdicated')).toBeNull();
    fireEvent.click(screen.getByText('world'));
    expect(screen.getByText('Ruler abdicated')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Clear'));
    expect(screen.getByText('Watching for world events…')).toBeTruthy();
  });

  it('unsubscribes everything on unmount', () => {
    const { unmount } = render(<EmergentEventFeed />);
    expect(handlers.size).toBeGreaterThan(50);
    unmount();
    expect(handlers.size).toBe(0);
  });
});
