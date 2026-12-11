import { trackKind } from './project';
import type { DAWProject, DAWTrack } from './types';

/**
 * What the clip editor says when it has no clip to show. A song with tracks
 * but nothing selected asks for a selection, not for a new track.
 */
export function editorEmptyHint(project: Pick<DAWProject, 'tracks'>, track: DAWTrack | null): string {
  if (track && trackKind(track) !== 'audio') return 'Double-click in the track lane (or an empty Session slot) to make a MIDI clip, then draw notes here.';
  if (track) return 'Press R (or the record key) to record onto the armed track.';
  if (project.tracks.some((t) => t.type !== 'master')) return 'Select a track or clip to edit.';
  return 'Add a track to start.';
}
