/**
 * Says in a few words what changed between two states of a song, so Undo can
 * name the step it takes back.
 */
import type { DAWProject, DAWTrack, DrumPattern } from './types';

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const quote = (s: string) => `“${s.length > 28 ? `${s.slice(0, 27)}…` : s}”`;
const several = (n: number, one: string) => (n === 1 ? `a ${one}` : `${n} ${one}s`);

function trackChange(a: DAWTrack, b: DAWTrack): string | null {
  const on = b.name;
  const was = new Map(a.clips.map((c) => [c.id, c])), now = new Map(b.clips.map((c) => [c.id, c]));
  const added = b.clips.filter((c) => !was.has(c.id)).length, gone = a.clips.filter((c) => !now.has(c.id)).length;
  if (added && gone) return `Changed the clips on ${on}`;
  if (added) return `Added ${several(added, 'clip')} to ${on}`;
  if (gone) return `Removed ${several(gone, 'clip')} from ${on}`;
  const moved = b.clips.find((c) => !same(was.get(c.id), c));
  if (moved) {
    const old = was.get(moved.id)!;
    if (!same(old.midiNotes, moved.midiNotes)) return `Changed the notes in ${quote(moved.name)}`;
    if (old.startBeat !== moved.startBeat) return `Moved ${quote(moved.name)}`;
    return `Changed ${quote(moved.name)}`;
  }
  if (a.mute !== b.mute) return `${b.mute ? 'Muted' : 'Unmuted'} ${on}`;
  if (a.solo !== b.solo) return `${b.solo ? 'Soloed' : 'Unsoloed'} ${on}`;
  if (a.armed !== b.armed) return `${b.armed ? 'Armed' : 'Disarmed'} ${on}`;
  if (a.name !== b.name) return `Renamed ${quote(a.name)}`;
  if (a.volume !== b.volume) return `Changed the volume of ${on}`;
  if (a.pan !== b.pan) return `Changed the pan of ${on}`;
  if (a.instrumentId !== b.instrumentId) return `Changed the sound of ${on}`;
  if (!same(a.effectChain, b.effectChain)) return `Changed the effects on ${on}`;
  if (!same(a.automationLanes, b.automationLanes)) return `Changed the automation on ${on}`;
  if (!same(a.drumPads, b.drumPads)) return `Changed the pads on ${on}`;
  return same(a, b) ? null : `Changed ${on}`;
}

function beatChange(a: DrumPattern | undefined, b: DrumPattern | undefined): string {
  const name = quote((b || a)!.name);
  if (!a || !b) return `${b ? 'Added' : 'Removed'} the beat ${name}`;
  if (a.tracks.length !== b.tracks.length) return `${b.tracks.length > a.tracks.length ? 'Added' : 'Removed'} a row in ${name}`;
  const rows = b.tracks.filter((r, i) => !same(a.tracks[i], r));
  if (rows.length !== 1 || !rows[0].name) return `Changed the beat ${name}`;
  const row = rows[0], old = a.tracks[b.tracks.indexOf(row)];
  if (!!old.mute !== !!row.mute) return `${row.mute ? 'Muted' : 'Unmuted'} ${row.name} in ${name}`;
  const flipped = row.steps.map((s, i) => (!!s.active !== !!old.steps[i]?.active ? i : -1)).filter((i) => i >= 0);
  if (flipped.length === 1) return `${row.steps[flipped[0]].active ? 'Placed' : 'Cleared'} ${row.name} on step ${flipped[0] + 1}`;
  return `Changed ${row.name} in ${name}`;
}

export function describeChange(a: DAWProject, b: DAWProject): string {
  const was = new Map(a.tracks.map((t) => [t.id, t])), now = new Map(b.tracks.map((t) => [t.id, t]));
  const added = b.tracks.filter((t) => !was.has(t.id)), gone = a.tracks.filter((t) => !now.has(t.id));
  if (added.length || gone.length) {
    if (added.length && gone.length) return 'Changed the tracks';
    const list = added.length ? added : gone;
    return `${added.length ? 'Added' : 'Removed'} ${list.length === 1 ? list[0].name : several(list.length, 'track')}`;
  }
  const changes = b.tracks.map((t) => (t === was.get(t.id) ? null : trackChange(was.get(t.id)!, t))).filter((x): x is string => !!x);
  if (changes.length > 1) return `Changed ${changes.length} tracks`;
  const beat = Object.keys({ ...a.drumPatterns, ...b.drumPatterns }).find((k) => !same(a.drumPatterns?.[k], b.drumPatterns?.[k]));
  if (changes.length) return changes[0];
  if (beat) return beatChange(a.drumPatterns[beat], b.drumPatterns[beat]);
  if (a.bpm !== b.bpm) return `Tempo ${a.bpm} to ${b.bpm}`;
  if (a.key !== b.key || a.scale !== b.scale || a.scaleMask !== b.scaleMask) return 'Changed the key';
  if (!same(a.timeSignature, b.timeSignature)) return 'Changed the time signature';
  if (a.title !== b.title) return 'Renamed the song';
  if (a.lyrics !== b.lyrics) return 'Changed the lyrics';
  if (a.transport.loopEnabled !== b.transport.loopEnabled) return `Turned the loop ${b.transport.loopEnabled ? 'on' : 'off'}`;
  if (a.transport.loopStart !== b.transport.loopStart || a.transport.loopEnd !== b.transport.loopEnd) return 'Moved the loop';
  if (a.transport.swing !== b.transport.swing) return 'Changed the swing';
  if (!same(a.masteringChain, b.masteringChain)) return 'Changed the mastering';
  if (!same(a.masterBus, b.masterBus)) return 'Changed the master channel';
  if (!same(a.synthPresets, b.synthPresets)) return 'Changed a sound';
  if (!same(a.arrangement, b.arrangement)) return 'Changed the arrangement';
  return 'Changed the song';
}
