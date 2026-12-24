/** Keeps the open song's recorded sounds loaded while it is edited. */

import type { DAWProject } from '../types';
import { soundStore, type SoundStore } from './bank';
import { effectsNow } from './effects';
import { padEffects, plannedNotes, prepareNotes, preparePads, prepareToPlay } from './prepare';
import { recordedInstrument, recordedKit } from './recorded';

export interface SoundStatus {
  /** Names still on their way. */
  loading: string[];
  /** Names that could not be loaded. */
  failed: string[];
}

const PADS = 'pads';
const nameOf = (id: string) => (id.startsWith(PADS) ? id.slice(PADS.length + 1).split(',').map((e) => effectsNow()?.find((x) => x.id === e)?.name || 'pad sounds').slice(0, 1)[0] : recordedInstrument(id)?.name || recordedKit(id)?.name || id);

export class LiveSounds {
  status: SoundStatus = { loading: [], failed: [] };
  private handsOn = new Map<string, 'loading' | 'ready' | 'failed'>();
  private lastKey = '';
  private work: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private context: () => BaseAudioContext, private changed: () => void, private store: () => SoundStore = soundStore) {}

  private publish(): void {
    const by = (s: string) => [...this.handsOn].filter(([, v]) => v === s).map(([id]) => nameOf(id));
    const next = { loading: by('loading'), failed: by('failed') };
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    this.changed();
  }

  /** Call on every edit. New instruments load straight away; the notes a song uses decode shortly after. */
  watch(project: DAWProject, retry = false): void {
    const ids = [...new Set(project.tracks.map((t) => t.instrumentId).filter((id): id is string => !!recordedInstrument(id) || !!recordedKit(id)))];
    const pads = padEffects(project);
    if (pads.length) ids.push(`${PADS}:${pads.join()}`);
    for (const id of [...this.handsOn.keys()]) if (!ids.includes(id)) this.handsOn.delete(id);
    if (!ids.length) { this.lastKey = ''; this.publish(); return; }
    let arrived = false;
    for (const id of ids) {
      const s = this.handsOn.get(id);
      if (s && !(retry && s === 'failed')) continue;
      arrived = true;
      this.handsOn.set(id, 'loading');
    }
    this.publish();
    if (this.timer) clearTimeout(this.timer);
    const run = () => { this.timer = null; this.work = this.fill(project, ids); };
    if (arrived) run();
    else this.timer = setTimeout(run, 180);
  }

  private async fill(project: DAWProject, ids: string[]): Promise<void> {
    const notes = plannedNotes(project);
    const key = notes.map((n) => `${n.trackId}:${n.pitch}:${n.velocity}`).sort().join('|') + ids.join();
    const fresh = ids.filter((id) => this.handsOn.get(id) === 'loading');
    if (key === this.lastKey && !fresh.length) return;
    this.lastKey = key;
    const ctx = this.context();
    const store = this.store();
    // The song's own notes come first, then the rest of each new instrument for playing by hand.
    await Promise.all(ids.map(async (id) => {
      const mine = new Set(project.tracks.filter((t) => t.instrumentId === id).map((t) => t.id));
      try {
        if (id.startsWith(PADS)) {
          await preparePads(ctx, project);
          if (this.handsOn.get(id) === 'loading') { this.handsOn.set(id, 'ready'); this.publish(); }
          return;
        }
        const zones = await prepareNotes(ctx, store, project, notes.filter((n) => mine.has(n.trackId)), { everyTake: true });
        store.pin(zones, ctx.sampleRate, id);
        if (this.handsOn.get(id) === 'loading') { this.handsOn.set(id, 'ready'); this.publish(); void prepareToPlay(ctx, store, id).catch(() => undefined); }
      } catch {
        if (this.handsOn.has(id)) { this.handsOn.set(id, 'failed'); this.lastKey = ''; this.publish(); }
      }
    }));
  }

  /** Wait for sounds on their way, but never hold playback for long. */
  async settle(maxMs = 6000): Promise<void> {
    if (![...this.handsOn.values()].includes('loading')) return;
    await Promise.race([this.work, new Promise<void>((r) => { setTimeout(r, maxMs); })]);
  }
}
