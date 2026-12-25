/**
 * Names and roles for new tracks. A new track is named after what plays on
 * it ("808 Bass", "Studio Kit"), its role follows the instrument's category,
 * and a name already in the project gets a number ("Drums 2"), so lists such
 * as the sidechain picker never show two tracks with the same name.
 */
import { allSynthPresets, DRUM_KITS, isDrumInstrument } from './presets';
import { recordedInstrument, type SoundFamily } from './sounds/recorded';
import type { DAWProject, TrackRole } from './types';

const CATEGORY_ROLES: Record<string, TrackRole> = {
  bass: 'bass',
  lead: 'synth',
  pluck: 'synth',
  synth: 'synth',
  pad: 'pad',
  strings: 'pad',
  keys: 'keys',
  piano: 'keys',
  organ: 'keys',
  guitar: 'guitar',
  drums: 'drums',
  kick: 'kick',
};

/** Mix roles for recorded instruments. Winds, brass and mallets carry melodies, so they sit with the synths. */
const FAMILY_ROLES: Record<SoundFamily, TrackRole> = {
  keys: 'keys', mallets: 'synth', guitars: 'guitar', basses: 'bass', strings: 'pad', brass: 'synth', winds: 'synth', world: 'synth', atmos: 'pad',
};

export function roleForCategory(category: string | undefined): TrackRole {
  return (category && CATEGORY_ROLES[category.toLowerCase()]) || 'other';
}

/**
 * The role an instrument plays. The sampler sits under Drums in the
 * instrument list and plays its slices from the drum grid, so it starts as
 * drums; the producer can change it in the track inspector.
 */
export function roleForInstrument(instrumentId: string | null | undefined, presets?: DAWProject['synthPresets']): TrackRole {
  if (!instrumentId) return 'other';
  if (isDrumInstrument(instrumentId)) return 'drums';
  const recorded = recordedInstrument(instrumentId);
  if (recorded) return FAMILY_ROLES[recorded.family];
  return roleForCategory(allSynthPresets(presets).find((p) => p.id === instrumentId)?.category);
}

/** What an instrument is called in the instrument list. */
export function instrumentName(instrumentId: string | null | undefined, presets?: DAWProject['synthPresets']): string | null {
  if (!instrumentId) return null;
  const kit = DRUM_KITS.find((k) => k.id === instrumentId);
  if (kit) return kit.name;
  const recorded = recordedInstrument(instrumentId);
  if (recorded) return recorded.name;
  return allSynthPresets(presets).find((p) => p.id === instrumentId)?.name || null;
}

// Order matters: the first match wins, so "kick" beats "drum" and "808" means bass.
const FILE_ROLES: Array<[RegExp, TrackRole]> = [
  [/\bkick|\bbd\b/i, 'kick'],
  [/drum|beat|perc|snare|clap|hi-?hat|\bhat|\bhh\b|break|groove|top ?loop/i, 'drums'],
  [/808|bass|\bsub\b/i, 'bass'],
  [/vox|vocal|voice|acapella|a cappella|adlib|ad-lib|hook|verse|chorus/i, 'vocal'],
  [/guitar|gtr/i, 'guitar'],
  [/piano|keys|rhodes|organ|chord/i, 'keys'],
  [/pad|string|choir|atmos/i, 'pad'],
  [/synth|lead|pluck|arp|melod/i, 'synth'],
  [/fx|riser|sweep|impact|noise|whoosh/i, 'fx'],
];

/** A best guess at what an imported file is, from its name. */
export function roleFromFileName(name: string): TrackRole {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ');
  for (const [re, role] of FILE_ROLES) if (re.test(base)) return role;
  return 'other';
}

/** `base`, or `base 2`, `base 3`… whichever is free in this project. */
export function uniqueTrackName(project: Pick<DAWProject, 'tracks'>, base: string): string {
  const clean = base.trim() || 'Track';
  const taken = new Set(project.tracks.map((t) => t.name.trim().toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${clean} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${clean} ${project.tracks.length + 1}`;
}

/** Was this name given by the studio (not typed by the producer)? */
export function isDefaultTrackName(name: string, instrumentId: string | null | undefined, presets?: DAWProject['synthPresets']): boolean {
  const bare = name.trim().replace(/ \d+$/, '').toLowerCase();
  const own = instrumentName(instrumentId, presets)?.toLowerCase();
  return bare === own || bare === 'drums' || bare === 'instrument';
}

/**
 * When a track's instrument changes, a name and role the studio picked follow
 * the new instrument. A name the producer typed is left alone.
 */
export function patchForInstrumentChange(
  project: Pick<DAWProject, 'tracks' | 'synthPresets'>,
  trackId: string,
  instrumentId: string,
): { instrumentId: string; name?: string; role?: TrackRole } {
  const t = project.tracks.find((x) => x.id === trackId);
  const patch: { instrumentId: string; name?: string; role?: TrackRole } = { instrumentId };
  if (!t || t.instrumentId === instrumentId) return patch;
  if (isDefaultTrackName(t.name, t.instrumentId, project.synthPresets)) {
    const next = instrumentName(instrumentId, project.synthPresets);
    if (next) patch.name = uniqueTrackName({ tracks: project.tracks.filter((x) => x.id !== trackId) }, next);
  }
  const oldRole = roleForInstrument(t.instrumentId, project.synthPresets);
  if (!t.role || t.role === oldRole || t.role === 'keys') patch.role = roleForInstrument(instrumentId, project.synthPresets);
  return patch;
}
