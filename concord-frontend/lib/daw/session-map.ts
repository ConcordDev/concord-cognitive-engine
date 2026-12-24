/** A small picture of a session: who plays when. Drawn from the session itself. */

import type { DAWProject } from './types';
import { TRACK_COLORS, projectEndBeat } from './project';
import { beatsPerBar } from './tempo-map';
import type { PlacedSound } from './sounds/arrange';

export interface MapRow { name: string; color: string; spans: Array<[start: number, beats: number]> }
export interface SessionMap { rows: MapRow[]; beats: number; bars: number }

export function sessionMap(project: DAWProject, sounds: readonly PlacedSound[] = []): SessionMap {
  const bpb = beatsPerBar(project.timeSignature);
  const rows: MapRow[] = project.tracks
    .filter((t) => t.type !== 'master' && t.type !== 'bus')
    .map((t) => ({ name: t.name, color: t.color, spans: t.clips.map((c): [number, number] => [c.startBeat, c.lengthBeats]) }));
  let end = projectEndBeat(project);
  for (const s of sounds) {
    let row = rows.find((r) => r.name === s.track);
    if (!row) { row = { name: s.track, color: TRACK_COLORS[rows.length % TRACK_COLORS.length], spans: [] }; rows.push(row); }
    const lead = ((s.lead || 0) * project.bpm) / 60;
    const start = Math.max(0, s.bar * bpb + (s.beat || 0) - lead);
    // One-shots are drawn as a short mark from their lead-in; how long they ring is only known once loaded.
    const beats = s.bars ? s.bars * bpb : Math.max(bpb / 4, lead);
    row.spans.push([start, beats]);
    end = Math.max(end, start + beats);
  }
  const bars = Math.max(1, Math.ceil(end / bpb));
  return { rows, beats: bars * bpb, bars };
}
