import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mockPush = vi.fn();
let mockPathname = '/hub';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => mockPathname,
}));

import { MiniPlayer } from '@/components/media/MiniPlayer';
import { useMediaStore } from '@/store/media';

const track = {
  id: 't1',
  title: 'night drive',
  artist: 'Conclaude',
  src: 'blob:track',
  lens: 'music',
};

const actions = {
  pause: vi.fn(),
  resume: vi.fn(),
  next: vi.fn(),
  prev: vi.fn(),
  stop: vi.fn(),
};

function setMedia(partial: Record<string, unknown>) {
  useMediaStore.setState({
    currentTrack: track,
    isPlaying: false,
    currentTime: 65,
    duration: 130,
    ...actions,
    ...partial,
  });
}

beforeEach(() => {
  mockPush.mockReset();
  Object.values(actions).forEach((fn) => fn.mockReset());
  mockPathname = '/hub';
});

describe('MiniPlayer', () => {
  it('renders nothing without a track', () => {
    setMedia({ currentTrack: null });
    const { container } = render(<MiniPlayer />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a paused track outside a lens, with its time and controls', () => {
    setMedia({});
    render(<MiniPlayer />);
    expect(screen.getByRole('region', { name: 'Global media player' })).toBeInTheDocument();
    expect(screen.getByText('night drive')).toBeInTheDocument();
    expect(screen.getByText('1:05 / 2:10')).toBeInTheDocument();
    expect(screen.getByText('N')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Play'));
    expect(actions.resume).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('Next track'));
    expect(actions.next).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('Previous track'));
    expect(actions.prev).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('Stop and close player'));
    expect(actions.stop).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('night drive'));
    expect(mockPush).toHaveBeenCalledWith('/lenses/music');
  });

  it('hides a paused track inside a lens so it does not cover the work', () => {
    mockPathname = '/lenses/code';
    setMedia({ isPlaying: false });
    const { container } = render(<MiniPlayer />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the bar inside a lens while the track is playing', () => {
    mockPathname = '/lenses/code';
    setMedia({ isPlaying: true, albumArt: '/cover.png', duration: 0 });
    render(<MiniPlayer />);
    fireEvent.click(screen.getByLabelText('Pause'));
    expect(actions.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1:05 / 0:00')).toBeInTheDocument();
  });

  it('keeps a paused track visible in the music lens', () => {
    mockPathname = '/lenses/music';
    setMedia({ isPlaying: false });
    render(<MiniPlayer />);
    expect(screen.getByLabelText('Play')).toBeInTheDocument();
  });
});
