/**
 * Group (sub) buses: a bus that tracks are routed into with their Output,
 * so drums or vocals can be balanced, compressed and soloed together.
 * Returns are the other kind of bus; they take sends.
 */

import type { DAWProject, DAWTrack, TrackRole } from './types';
import { createBus } from './project';
import { uniqueTrackName } from './track-naming';

export const NEW_GROUP = '__new_group__';

export function isGroupBus(t: Pick<DAWTrack, 'type' | 'vca' | 'busRole'> | null | undefined): boolean {
  return !!t && t.type === 'bus' && !t.vca && t.busRole === 'group';
}

export function isReturnBus(t: Pick<DAWTrack, 'type' | 'vca' | 'busRole'> | null | undefined): boolean {
  return !!t && t.type === 'bus' && !t.vca && t.busRole !== 'group';
}

const GROUP_NAMES: Partial<Record<TrackRole, string>> = {
  drums: 'Drums bus',
  kick: 'Drums bus',
  vocal: 'Vocals bus',
  bass: 'Bass bus',
  keys: 'Keys bus',
  guitar: 'Guitars bus',
  synth: 'Synths bus',
  pad: 'Synths bus',
};

/** "Drums bus" for a drum track, "Vocals bus" for a vocal, else "Group". */
export function groupNameFor(role: TrackRole | undefined): string {
  return (role && GROUP_NAMES[role]) || 'Group';
}

/** Tracks whose Output goes straight into this bus. */
export function groupMembers(project: Pick<DAWProject, 'tracks'>, busId: string): DAWTrack[] {
  return project.tracks.filter((t) => t.id !== busId && t.type !== 'master' && !t.vca && t.outputTarget === busId);
}

/** Would routing `trackId` into `busId` feed the bus back into itself? */
export function wouldLoop(project: Pick<DAWProject, 'tracks'>, trackId: string, busId: string): boolean {
  if (trackId === busId) return true;
  const byId = new Map(project.tracks.map((t) => [t.id, t]));
  let cursor: string | undefined = busId;
  for (let i = 0; i < 32 && cursor && cursor !== 'master'; i++) {
    if (cursor === trackId) return true;
    cursor = byId.get(cursor)?.outputTarget;
  }
  return false;
}

/**
 * Add an empty group bus. With `routeTrackId`, it is named for that track's
 * role, takes its colour, sits where that track's audio was going, and the
 * track is routed into it. Returns the project and the new bus id.
 */
export function addGroupBus(project: DAWProject, routeTrackId?: string | null): { project: DAWProject; busId: string } {
  const src = routeTrackId ? project.tracks.find((t) => t.id === routeTrackId && t.type !== 'master' && !t.vca) : undefined;
  const role: TrackRole = src ? (src.role === 'kick' ? 'drums' : src.role || 'other') : 'other';
  const base = createBus(project.tracks.length, uniqueTrackName(project, groupNameFor(src?.role)));
  const bus: DAWTrack = {
    ...base,
    busRole: 'group',
    role,
    color: src?.color || base.color,
    // The group takes over where the track was going (master, or a parent group).
    outputTarget: src && src.outputTarget && src.outputTarget !== src.id ? src.outputTarget : 'master',
  };
  const tracks = project.tracks.map((t) => (src && t.id === src.id ? { ...t, outputTarget: bus.id } : t));
  return { project: { ...project, tracks: [...tracks, bus] }, busId: bus.id };
}
