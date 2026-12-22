import { describe, it, expect } from 'vitest';
import { editorEmptyHint } from '@/lib/daw/editor-hint';
import { createProject, createTrack } from '@/lib/daw/project';

describe('clip editor empty state', () => {
  it('asks for a track only when the song has none', () => {
    expect(editorEmptyHint({ tracks: [] }, null)).toBe('Add a track to start.');
    // The master alone doesn't count as a track to edit.
    expect(editorEmptyHint({ tracks: [{ ...createTrack('audio', 0), type: 'master' as const }] }, null)).toBe('Add a track to start.');
  });

  it('asks for a selection when tracks exist and none is selected', () => {
    const project = { ...createProject('t'), tracks: [createTrack('drums', 0), createTrack('instrument', 1), createTrack('audio', 2)] };
    expect(editorEmptyHint(project, null)).toBe('Select a track or clip to edit.');
  });

  it('keeps the track-specific hints when a track is selected', () => {
    const keys = createTrack('instrument', 0);
    const vocal = createTrack('audio', 1);
    const project = { ...createProject('t'), tracks: [keys, vocal] };
    expect(editorEmptyHint(project, keys)).toMatch(/Double-click in the track lane/);
    expect(editorEmptyHint(project, vocal)).toMatch(/Press R/);
  });
});
