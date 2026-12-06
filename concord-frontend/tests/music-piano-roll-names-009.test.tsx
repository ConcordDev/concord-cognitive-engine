// §6-flagged fixer-authored gate for FIX-music-009 (B6).
// B3 sampled 85 piano-roll buttons and only the eight C-row keys
// carried accessible names: row buttons rendered text only for
// pitch % 12 === 0. Every row button must identify its note.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMidiClip, createTrack } from '@/lib/daw/project';
import { PianoRoll } from '@/components/studio/daw/PianoRoll';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

describe('FIX-music-009 piano-roll accessible names', () => {
  it('every piano-roll row button carries a note name, not only C rows', () => {
    const track = createTrack('instrument', 0);
    const clip = createMidiClip(track, 0, 4, []);
    render(
      <PianoRoll
        track={track}
        clip={clip}
        songKey="C"
        songScale="major"
        onChange={() => {}}
        onClipChange={() => {}}
        onAudition={() => {}}
      />,
    );
    const rows = screen.getAllByRole('button').filter((el) => el.hasAttribute('data-scale'));
    expect(rows).toHaveLength(85);
    for (const el of rows) {
      expect(el.getAttribute('aria-label') || el.textContent).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'C#4' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'F#3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'B3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'C8' })).toBeTruthy();
  });
});
