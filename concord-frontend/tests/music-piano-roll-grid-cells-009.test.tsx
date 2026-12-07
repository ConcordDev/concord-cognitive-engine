// §6-flagged fixer-authored gate for FIX-music-009 return leg (B6).
// B3's re-review (dossier 7455, run 10:56-11:09 ET Dec 6) found the 85
// piano-roll row buttons named by note only, but NO note cell named as a
// grid cell with note + step: existing notes were exposed only as generic
// descriptions such as 'E5 vel 92' with no step/time. PR #3045 named the
// rows; the cells themselves (plain divs with a title) stayed unnamed.
// Every note cell must carry an accessible name with its note and its
// grid step.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMidiClip, createTrack } from '@/lib/daw/project';
import { PianoRoll } from '@/components/studio/daw/PianoRoll';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

describe('FIX-music-009 return leg — piano-roll grid cells named note + step', () => {
  it('every note cell carries an accessible name with note and step', () => {
    const track = createTrack('instrument', 0);
    const notes = [
      { id: 'n1', pitch: 64, startBeat: 2, lengthBeats: 0.5, velocity: 92, channel: 0 },
      { id: 'n2', pitch: 60, startBeat: 0, lengthBeats: 1, velocity: 100, channel: 0 },
    ];
    const clip = createMidiClip(track, 0, 4, notes);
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
    // Default grid is 0.25 beats, so startBeat 2 is grid step 9 (1-based)
    // and startBeat 0 is step 1. Query the cells by testid: the row
    // buttons carry the same note names, so a bare name query would match
    // both.
    const cells = screen.getAllByTestId('studio-note');
    expect(cells).toHaveLength(2);
    const byLabel = new Map(cells.map((c) => [c.getAttribute('aria-label'), c]));
    expect(byLabel.get('E4, step 9')).toBeTruthy();
    expect(byLabel.get('C4, step 1')).toBeTruthy();
    for (const cell of cells) {
      expect(cell.getAttribute('role')).toBe('button');
      expect(cell.getAttribute('tabindex')).toBe('0');
      expect(cell.getAttribute('aria-label')).toMatch(/step \d+/);
    }
  });
});
