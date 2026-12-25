/**
 * Keeps a song's undo steps on this device, so leaving the song or reloading
 * the page does not lock in a mistake. Steps come back only when the song that
 * opens is exactly the one they were kept for.
 */
import type { LocalStore } from './persistence';
import { normalizeProject, snapshotForSave, snapshotHash } from './project';
import type { DAWProject } from './types';

/** How many steps each way outlive the page. */
export const KEPT_STEPS = 60;
export interface Steps { past: DAWProject[]; future: DAWProject[] }

const keyFor = (id: string) => `steps:${id}`;
/** What the song looks like once it has been stored and opened again. */
const openedHash = (p: DAWProject) => snapshotHash(normalizeProject(snapshotForSave(p), p.title));
const bare = (p: DAWProject): DAWProject => ({ ...p, audioBuffers: {} });

export async function keepSteps(store: LocalStore, present: DAWProject, { past, future }: Steps): Promise<void> {
  // One value holds every step: parts of the song that did not change between steps are stored once.
  const project = { past: past.slice(-KEPT_STEPS).map(bare), future: future.slice(0, KEPT_STEPS).map(bare) };
  await store.putJournal({ key: keyFor(present.id), projectId: present.id, savedAt: Date.now(), hash: openedHash(present), baseRev: 0, project });
}

export async function recallSteps(store: LocalStore, present: DAWProject): Promise<Steps | null> {
  const kept = await store.getJournal(keyFor(present.id));
  if (!kept || kept.hash !== openedHash(present)) return null;
  const steps = kept.project as Partial<Steps> | null;
  if (!Array.isArray(steps?.past) || !Array.isArray(steps.future)) return null;
  const chain = (list: DAWProject[]) => { let near = present; return list.map((p) => (near = openStep(p, near))); };
  return { past: chain(steps.past.reverse()).reverse(), future: chain(steps.future) };
}

/**
 * Read a kept step the way a stored song is read, then point every part that
 * is equal in the step beside it at that one, so steps still share what did
 * not change between them.
 */
function openStep(raw: DAWProject, near: DAWProject): DAWProject {
  const p = { ...normalizeProject(snapshotForSave(raw), raw.title), id: near.id };
  const share = <T,>(a: T, b: T | undefined): T => (b !== undefined && JSON.stringify(a) === JSON.stringify(b) ? b : a);
  const beside = new Map(near.tracks.map((t) => [t.id, t]));
  return {
    ...p,
    tracks: p.tracks.map((t) => share(t, beside.get(t.id))),
    synthPresets: share(p.synthPresets, near.synthPresets),
    drumPatterns: share(p.drumPatterns, near.drumPatterns),
    audioAssets: share(p.audioAssets, near.audioAssets),
  };
}
