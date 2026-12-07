// FIX-music-005 — the Studio tempo field silently reverted out-of-range
// entries: typing 0 (and Enter) left the field at 92 with no range message
// on either method. The transport now refuses out-of-range tempos with the
// allowed range shown, and keeps the applied tempo. An in-range entry still
// applies immediately.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0 }),
}));
vi.mock('@/components/booth/RoomSwitch', () => ({
  RoomSwitch: () => null,
}));

import { TransportBar } from '@/components/studio/daw/TransportBar';
import { TEMPO_MIN, TEMPO_MAX } from '@/lib/daw/tempo-map';
import type { DAWProject } from '@/lib/daw/types';

function project(bpm: number): DAWProject {
  return {
    id: 't', title: 'Test', bpm, key: 'C', scale: 'major',
    timeSignature: [4, 4], genre: null, tracks: [],
    masterBus: {}, masteringChain: {}, arrangement: {},
    transport: { loopEnabled: false }, audioBuffers: {},
    synthPresets: {}, drumPatterns: {}, createdAt: 0, updatedAt: 0,
    sessionDTUIds: [],
  } as unknown as DAWProject;
}

function renderBar(bpm: number, onBpm: (v: number) => void) {
  const noop = () => {};
  render(
    <TransportBar
      project={project(bpm)}
      room={'live' as never}
      onRoom={noop}
      transport={'stopped' as never}
      recording={false}
      metronome={false}
      save={{ status: 'idle' }}
      canUndo={false}
      canRedo={false}
      onBack={noop}
      onPlay={noop}
      onStop={noop}
      onRecord={noop}
      onToggleLoop={noop}
      onToggleMetronome={noop}
      onBpm={onBpm}
      onTimeSignature={noop}
      onKeyScale={noop}
      onDetectKey={async () => ({ key: 'C', scale: 'major', scaleMask: undefined }) as never}
      onRename={noop}
      onUndo={noop}
      onRedo={noop}
      onSaveNow={noop}
      onVersions={noop}
      onAutoMix={noop}
      onExport={noop}
      onPublish={noop}
    />,
  );
  return screen.getByLabelText('Tempo (BPM)') as HTMLInputElement;
}

describe('FIX-music-005 — out-of-range tempo is refused with the range shown', () => {
  it('typing 0 keeps 92 and shows the allowed range', () => {
    const onBpm = vi.fn();
    const input = renderBar(92, onBpm);
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onBpm).not.toHaveBeenCalled();
    expect(input.value).toBe('92');
    expect(screen.getByRole('alert')).toHaveTextContent(
      `Tempo must be between ${TEMPO_MIN} and ${TEMPO_MAX} BPM.`,
    );
  });

  it('values outside the range on either side are refused the same way', () => {
    const onBpm = vi.fn();
    const input = renderBar(92, onBpm);
    fireEvent.change(input, { target: { value: String(TEMPO_MIN - 1) } });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.change(input, { target: { value: String(TEMPO_MAX + 1) } });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onBpm).not.toHaveBeenCalled();
    expect(input.value).toBe('92');
  });

  it('an in-range tempo still applies and clears the message', () => {
    const onBpm = vi.fn();
    const input = renderBar(92, onBpm);
    fireEvent.change(input, { target: { value: '0' } });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.change(input, { target: { value: '120' } });
    expect(onBpm).toHaveBeenCalledWith(120);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
