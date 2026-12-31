/** Pure project edits used by the Studio editor (each returns a new project). */

import { isRecorded } from '@/lib/daw/sounds/recorded';
import type { DAWProject, DAWTrack, DAWClip, MIDINote, EffectInstance } from '@/lib/daw/types';
import { createTrack, createMidiClip, createAudioClip, newId, type NewTrackKind } from '@/lib/daw/project';
import { isDrumInstrument, resolveTrackPreset } from '@/lib/daw/presets';
import { emptyPattern } from '@/lib/daw/drum-steps';
import { instrumentName, roleForInstrument, uniqueTrackName } from '@/lib/daw/track-naming';

/**
 * Give one synth track its own copy of the sound it plays, so knob edits stop
 * changing every other track on the same preset. The copy carries this
 * track's glide, which then lives in the copy. One undo step.
 */
export function forkTrackPreset(p: DAWProject, trackId: string, makeId: () => string = () => newId('preset')): DAWProject {
  const track = p.tracks.find((t) => t.id === trackId);
  if (!track || track.type === 'audio' || isDrumInstrument(track.instrumentId) || isRecorded(track.instrumentId)) return p;
  const base = resolveTrackPreset(track.instrumentId, p.synthPresets);
  const id = makeId();
  const copy = {
    ...JSON.parse(JSON.stringify(base)),
    id,
    name: `${base.name} (${track.name})`.slice(0, 60),
    ...(typeof track.glide === 'number' ? { portamento: track.glide } : {}),
  };
  return {
    ...p,
    synthPresets: { ...(p.synthPresets || {}), [id]: copy },
    tracks: p.tracks.map((t) => {
      if (t.id !== trackId) return t;
      const { glide: _glide, ...rest } = t;
      return { ...rest, instrumentId: id };
    }),
  };
}

export const mapTrack = (p: DAWProject, id: string, fn: (t: DAWTrack) => DAWTrack): DAWProject => ({
  ...p,
  tracks: p.tracks.map((t) => (t.id === id ? fn(t) : t)),
});

export const mapClip = (p: DAWProject, clipId: string, fn: (c: DAWClip) => DAWClip): DAWProject => ({
  ...p,
  tracks: p.tracks.map((t) => (t.clips.some((c) => c.id === clipId) ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? fn(c) : c)) } : t)),
});

export function findClip(p: DAWProject, clipId: string | null): { track: DAWTrack; clip: DAWClip } | null {
  if (!clipId) return null;
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

export function addTrack(p: DAWProject, kind: NewTrackKind, instrumentId?: string): { project: DAWProject; track: DAWTrack } {
  const draft = createTrack(kind, p.tracks.length, { instrumentId });
  const base = kind === 'audio' ? 'Audio' : instrumentName(draft.instrumentId, p.synthPresets) || (kind === 'drums' ? 'Drums' : 'Instrument');
  const role = kind === 'audio' ? draft.role : roleForInstrument(draft.instrumentId, p.synthPresets);
  const track: DAWTrack = { ...draft, name: uniqueTrackName(p, base), role };
  return { project: { ...p, tracks: [...p.tracks, track] }, track };
}

export function removeTrack(p: DAWProject, id: string): DAWProject {
  return { ...p, tracks: p.tracks.filter((t) => t.id !== id).map((t) => (t.duck?.sourceTrackId === id ? { ...t, duck: undefined } : t)) };
}

export function duplicateTrack(p: DAWProject, id: string): DAWProject {
  const i = p.tracks.findIndex((t) => t.id === id);
  if (i < 0) return p;
  const src = p.tracks[i];
  const tid = newId('trk');
  const takeIds = new Map<string, string>();
  const takes = (src.takes || []).map((t) => {
    const id = newId('take');
    takeIds.set(t.id, id);
    return { ...t, id };
  });
  const comp = (src.comp || []).flatMap((r) => {
    const takeId = takeIds.get(r.takeId);
    return takeId ? [{ ...r, takeId }] : [];
  });
  const copy: DAWTrack = {
    ...src,
    id: tid,
    name: `${src.name} copy`,
    armed: false,
    clips: src.clips.map((c) => ({ ...c, id: newId('clip'), trackId: tid, midiNotes: c.midiNotes?.map((n) => ({ ...n, id: newId('n') })) })),
    effectChain: src.effectChain.map((e) => ({ ...e, id: e.id.startsWith('am-') ? e.id : newId('fx') })),
    takes,
    comp,
  };
  const tracks = [...p.tracks];
  tracks.splice(i + 1, 0, copy);
  return { ...p, tracks };
}

export function addMidiClip(p: DAWProject, trackId: string, startBeat: number, lengthBeats = 4, slot?: number): { project: DAWProject; clip: DAWClip | null } {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t || t.type !== 'midi') return { project: p, clip: null }; // audio, return and bus tracks take no MIDI
  const clip = createMidiClip(t, Math.max(0, startBeat), lengthBeats);
  if (slot !== undefined) clip.slot = slot;
  return { project: mapTrack(p, trackId, (x) => ({ ...x, clips: [...x.clips, clip] })), clip };
}

/** A new clip on a drum track opens on empty pads, not on a question. */
export function addPlayableClip(p: DAWProject, trackId: string, startBeat: number, lengthBeats: number, slot?: number): { project: DAWProject; clip: DAWClip | null } {
  const r = addMidiClip(p, trackId, startBeat, lengthBeats, slot);
  if (!r.clip || !isDrumInstrument(p.tracks.find((t) => t.id === trackId)?.instrumentId)) return r;
  const pattern = emptyPattern(newId('pat'), 16);
  const clip = { ...r.clip, patternId: pattern.id };
  return { project: { ...mapClip(r.project, clip.id, () => clip), drumPatterns: { ...r.project.drumPatterns, [pattern.id]: pattern } }, clip };
}

export function addAudioClip(p: DAWProject, trackId: string, startBeat: number, lengthBeats: number, bufferId: string, name: string, slot?: number): { project: DAWProject; clip: DAWClip | null } {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) return { project: p, clip: null };
  const clip = createAudioClip(t, Math.max(0, startBeat), lengthBeats, bufferId, name);
  if (slot !== undefined) clip.slot = slot;
  return { project: mapTrack(p, trackId, (x) => ({ ...x, clips: [...x.clips, clip] })), clip };
}

/**
 * Where a clicked sound effect goes: an effects track with room at that spot
 * (the selected one first), or null for a new track. A background always gets
 * its own track, so its level can be set on its own.
 */
export function effectTrackFor(p: DAWProject, selected: string | null, beat: number, lengthBeats: number, background: boolean): string | null {
  if (background) return null;
  const free = (t: DAWTrack) => t.type === 'audio' && t.role === 'fx' && t.clips.every((c) => !c.seamless && (c.startBeat >= beat + lengthBeats || c.startBeat + c.lengthBeats <= beat));
  const order = [...p.tracks].sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  return order.find(free)?.id || null;
}

export const isSamplerTrack = (t: DAWTrack | undefined | null): boolean => !!t && t.type === 'midi' && t.instrumentId === 'drums:sampler';

/** Where a clip may live: audio clips on audio tracks, MIDI clips on instrument and drum tracks. Buses hold no clips. */
export function clipFits(track: DAWTrack | undefined, clip: Pick<DAWClip, 'type'>): boolean {
  if (!track) return false;
  return clip.type === 'audio' ? track.type === 'audio' : track.type === 'midi';
}

/** What dropping a clip on a track does: move it there, load it into that sampler, or nothing. */
export function clipDropAction(target: DAWTrack | undefined, clip: Pick<DAWClip, 'type' | 'audioBufferId' | 'trackId'>): 'move' | 'sample' | 'none' {
  if (!target) return 'none';
  if (target.id === clip.trackId) return 'move';
  if (clip.type === 'audio' && clip.audioBufferId && isSamplerTrack(target)) return 'sample';
  return clipFits(target, clip) ? 'move' : 'none';
}

/**
 * Move a clip to another track and beat. A clip that can't live on the target
 * stays on its track at the new beat; use clipDropAction first to tell the user.
 */
export function moveClip(p: DAWProject, clipId: string, toTrackId: string, startBeat: number): DAWProject {
  const found = findClip(p, clipId);
  if (!found) return p;
  const target = p.tracks.find((t) => t.id === toTrackId);
  const destId = clipFits(target, found.clip) ? toTrackId : found.track.id;
  const moved = { ...found.clip, trackId: destId, startBeat: Math.max(0, startBeat) };
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      let clips = t.clips.filter((c) => c.id !== clipId);
      if (t.id === destId) clips = [...clips, moved];
      return clips === t.clips ? t : { ...t, clips };
    }),
  };
}

/** Load an audio asset into a sampler track, replacing its slices. The source clip stays where it is. */
export function loadSample(p: DAWProject, trackId: string, assetId: string, slices: DAWTrack['slices'] = []): DAWProject {
  return mapTrack(p, trackId, (t) => (isSamplerTrack(t) ? { ...t, sampleId: assetId, slices } : t));
}

export function resizeClip(p: DAWProject, clipId: string, lengthBeats: number): DAWProject {
  return mapClip(p, clipId, (c) => ({ ...c, lengthBeats: Math.max(0.25, lengthBeats), loopLength: c.looped ? c.loopLength : Math.max(0.25, lengthBeats) }));
}

export function deleteClip(p: DAWProject, clipId: string): DAWProject {
  return { ...p, tracks: p.tracks.map((t) => (t.clips.some((c) => c.id === clipId) ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) } : t)) };
}

export function duplicateClip(p: DAWProject, clipId: string): { project: DAWProject; clip: DAWClip | null } {
  const found = findClip(p, clipId);
  if (!found) return { project: p, clip: null };
  const c = found.clip;
  const copy: DAWClip = { ...c, id: newId('clip'), startBeat: c.startBeat + c.lengthBeats, midiNotes: c.midiNotes?.map((n) => ({ ...n, id: newId('n') })), slot: c.slot !== undefined ? c.slot + 1 : undefined };
  return { project: mapTrack(p, found.track.id, (t) => ({ ...t, clips: [...t.clips, copy] })), clip: copy };
}

export function setNotes(p: DAWProject, clipId: string, notes: MIDINote[]): DAWProject {
  return mapClip(p, clipId, (c) => ({ ...c, midiNotes: notes }));
}

export function setEffects(p: DAWProject, trackId: string, effects: EffectInstance[]): DAWProject {
  return mapTrack(p, trackId, (t) => ({ ...t, effectChain: effects }));
}

/** Quantize note starts (and optionally lengths) to `grid` beats. */
export function quantizeNotes(notes: MIDINote[], grid: number, lengths = false): MIDINote[] {
  return notes.map((n) => ({
    ...n,
    startBeat: Math.max(0, Math.round(n.startBeat / grid) * grid),
    lengthBeats: lengths ? Math.max(grid, Math.round(n.lengthBeats / grid) * grid) : n.lengthBeats,
  }));
}


/**
 * Where a double-clicked MIDI clip starts. The first clip on a track starts at
 * bar 1, so a beat begins with the song; after that, clips land on the bar
 * that was clicked. Returns and buses take no clips (null).
 */
export function newClipStart(p: DAWProject, trackId: string, clickedBeat: number): number | null {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t || t.type !== 'midi') return null;
  if (!t.clips.some((c) => c.slot === undefined || c.slot === null)) return 0; // session-slot clips don't count
  return Math.max(0, clickedBeat);
}

/** The selected clip if it sits on this track, otherwise nothing. */
export function clipOnTrack(p: DAWProject, clipId: string | null, trackId: string): string | null {
  if (!clipId) return null;
  return findClip(p, clipId)?.track.id === trackId ? clipId : null;
}
