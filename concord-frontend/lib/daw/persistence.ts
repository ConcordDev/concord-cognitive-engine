/**
 * Studio persistence: server-side projects tied to the signed-in user, audio
 * files uploaded to the server (so takes follow you to any device), a local
 * crash-recovery journal, debounced autosave, and version snapshots.
 *
 * Transport is injectable so the save → reload → load round-trip is unit-tested.
 */

import type { DAWProject, AudioAssetMeta } from './types';
import { normalizeProject, snapshotForSave, snapshotHash } from './project';
import { encodeWav, decodeWav } from './wav';
import type { PcmAudio } from './render';
import { renderStockSound, stockSound } from './stock-sounds';
import { effectAudio, effectIdOf } from './sounds/effects';
import { demoSongAudio, isDemoSongAudio } from './demo-song';

/** `waiting`: the server is busy or unreachable; the work is kept on this device and the save retries later. */
/** `device`: nobody is signed in, so the work lives on this device until they make an account. */
export type SaveStatus = 'device' | 'idle' | 'unsaved' | 'saving' | 'saved' | 'offline' | 'waiting' | 'error';

export interface ProjectRecord {
  id: string;
  name: string;
  updatedAt: string;
  rev?: number;
  daw?: unknown;
  bpm?: number;
  key?: string;
  scale?: string;
  genre?: string | null;
  timeSignature?: unknown;
}

export interface VersionMeta {
  id: string;
  at: string;
  label: string;
  rev: number;
}

/** `background`: an autosave nobody is waiting on. The server may shed it first; the saver retries it later. */
export interface SaveCallOptions {
  background?: boolean;
}

export interface StudioTransport {
  create(project: DAWProject, opts?: SaveCallOptions): Promise<ProjectRecord>;
  save(project: DAWProject, baseRev: number, opts?: SaveCallOptions): Promise<ProjectRecord>;
  get(id: string): Promise<ProjectRecord | null>;
  list(): Promise<ProjectRecord[]>;
  delete(id: string): Promise<void>;
  versions(id: string): Promise<VersionMeta[]>;
  snapshot(id: string, label: string): Promise<VersionMeta | null>;
  restore(id: string, versionId: string): Promise<ProjectRecord | null>;
  uploadAudio(projectId: string, assetId: string, bytes: Uint8Array, onProgress?: (f: number) => void, opts?: SaveCallOptions): Promise<void>;
  downloadAudio(projectId: string, assetId: string): Promise<ArrayBuffer | null>;
}

export interface LocalStore {
  putAudio(a: { id: string; projectId: string; name: string; sampleRate: number; channelData: Float32Array[]; createdAt: number }): Promise<unknown>;
  getAudio(id: string): Promise<{ sampleRate: number; channelData: Float32Array[] } | undefined>;
  putJournal(e: { key: string; projectId: string; savedAt: number; hash: string; baseRev: number; project: unknown }): Promise<unknown>;
  getJournal(key: string): Promise<{ savedAt: number; hash: string; baseRev: number; project: unknown } | undefined>;
  deleteJournal(key: string): Promise<unknown>;
}

export const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // stays under proxy body limits

/** First wait after a busy or unreachable server, doubled on each failure up to SAVE_BACKOFF_MAX_MS. */
export const SAVE_BACKOFF_BASE_MS = 5000;
export const SAVE_BACKOFF_MAX_MS = 60000;

/**
 * True for a failure that says "try again later" rather than "this save is wrong":
 * no response, a timeout, rate limiting, or the server shedding load (502/503/504).
 */
export function isTransientSaveError(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && [0, 408, 429, 502, 503, 504].includes(status)) return true;
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /network|timed? ?out|offline|failed to fetch|busy|overloaded|warming|did not respond|econn/i.test(msg);
}

/** Wait before the next automatic save after `failures` transient failures in a row (1 → base). */
export function saveBackoffMs(failures: number, retryAfterS?: number): number {
  const n = Math.max(1, Math.floor(failures));
  const exp = Math.min(SAVE_BACKOFF_MAX_MS, SAVE_BACKOFF_BASE_MS * 2 ** (n - 1));
  const hint = typeof retryAfterS === 'number' && retryAfterS > 0 ? retryAfterS * 1000 : 0;
  return Math.min(SAVE_BACKOFF_MAX_MS, Math.max(exp, hint));
}

/**
 * A stock sound is rebuilt the same way on any device (seeded synthesis), and
 * a library effect is fetched again from the site, so neither needs a server
 * copy of its own.
 */
export function isRebuildableStock(a: AudioAssetMeta): boolean {
  return !!a.stockId && (!!stockSound(a.stockId) || !!effectIdOf(a.stockId) || isDemoSongAudio(a.stockId));
}

/** The sound itself, ready to own: callers may change it. */
async function rebuildStock(stockId: string, sampleRate: number): Promise<PcmAudio | null> {
  if (isDemoSongAudio(stockId)) return demoSongAudio(new OfflineAudioContext(1, 1, sampleRate), stockId).catch(() => null);
  const effect = effectIdOf(stockId);
  const r = effect
    ? await effectAudio(new OfflineAudioContext(1, 1, sampleRate), effect).catch(() => null)
    : renderStockSound(stockId, sampleRate);
  // Copy: both libraries share what they return, and clip edits must not change it.
  return r ? { channels: r.channels.map((c) => c.slice()), sampleRate: r.sampleRate } : null;
}

export function journalKey(projectId: string): string {
  return `project:${projectId}`;
}

/** Save → load must be identical; this is the exact transform both sides use. */
export function toServerDaw(p: DAWProject): DAWProject {
  return snapshotForSave(p);
}

export function fromServerRecord(rec: ProjectRecord): DAWProject {
  // A song an agent has only named and set the tempo of has no arrangement yet; it opens on those settings.
  const { bpm, key, scale, genre } = rec;
  const meter = typeof rec.timeSignature === 'string' ? rec.timeSignature.split('/').map(Number) : rec.timeSignature;
  const p = normalizeProject(rec.daw ?? { bpm, key, scale, genre: genre ?? null, timeSignature: meter }, rec.name);
  return { ...p, id: rec.id, title: p.title || rec.name };
}

export interface AutosaveOptions {
  transport: StudioTransport;
  local: LocalStore;
  debounceMs?: number;
  intervalMs?: number;
  onStatus?: (s: SaveStatus, info?: { at?: number; error?: string }) => void;
  /** Called when the server assigns a real id (first save of a new project). */
  onProjectId?: (oldId: string, newId: string) => void;
  /** Called after audio uploads mark assets as uploaded. */
  onAssetsUploaded?: (ids: string[]) => void;
  /** True for a visitor without an account: their work stays on this device and no save is sent. */
  signedOut?: () => boolean;
  /** Clock, injectable for tests. */
  now?: () => number;
}

export interface FlushOptions {
  /** The person asked for this save (Save button, ⌘S): send it now even while backing off, at normal priority. */
  user?: boolean;
}

/**
 * Debounced autosave. `update()` on every edit writes the local journal
 * (≈immediately) and schedules a server save once editing pauses; a 30 s
 * interval catches anything missed. Saves are serialized; the newest state
 * always wins.
 *
 * Automatic saves are sent as background requests. When the server is busy
 * or unreachable the saver keeps the work in the local journal, shows
 * `waiting`, and backs off (5 s, 10 s, 20 s … up to a minute) instead of
 * retrying on every edit, so a struggling server is not hit harder by the
 * studio. A save the person asks for goes out at once.
 */
export class Autosaver {
  private o: Required<Pick<AutosaveOptions, 'debounceMs' | 'intervalMs'>> & AutosaveOptions;
  private latest: DAWProject | null = null;
  private savedHash = '';
  private rev = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private journalTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private inflight: Promise<void> | null = null;
  private status: SaveStatus = 'idle';
  private uploading = new Set<string>();
  private uploadRun: Promise<void> | null = null;
  private failures = 0;
  private retryAt = 0;
  private disposed = false;

  constructor(opts: AutosaveOptions) {
    this.o = { debounceMs: 3000, intervalMs: 30000, ...opts };
    if (typeof setInterval !== 'undefined') this.interval = setInterval(() => { void this.flush(); }, this.o.intervalMs);
  }

  get currentStatus(): SaveStatus { return this.status; }
  get revision(): number { return this.rev; }
  /** When the next automatic save may go out after a busy server (0 = not backing off). */
  get nextRetryAt(): number { return this.retryAt; }

  private now(): number { return this.o.now ? this.o.now() : Date.now(); }

  /** Seed with the state just loaded from the server (not dirty). */
  prime(p: DAWProject, rev: number): void {
    this.latest = p;
    this.rev = rev || 0;
    this.savedHash = snapshotHash(p);
    this.setStatus('saved');
  }

  update(p: DAWProject): void {
    if (this.disposed) return;
    this.latest = p;
    const h = snapshotHash(p);
    if (h === this.savedHash) return;
    // While backing off, keep saying so: the newest edit is in the journal and goes with the next try.
    if (this.status !== 'waiting') this.setStatus('unsaved');
    if (this.journalTimer) clearTimeout(this.journalTimer);
    this.journalTimer = setTimeout(() => { void this.writeJournal(); }, 250);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, this.o.debounceMs);
  }

  private async writeJournal(): Promise<void> {
    const p = this.latest;
    if (!p) return;
    try {
      await this.o.local.putJournal({ key: journalKey(p.id), projectId: p.id, savedAt: Date.now(), hash: snapshotHash(p), baseRev: this.rev, project: toServerDaw(p) });
    } catch { /* storage full / private mode: server save still runs */ }
  }

  /**
   * Save now (awaits any save already running, then saves the newest state).
   * Without `user`, this is an automatic save: it waits out a busy server's backoff.
   */
  async flush(opts: FlushOptions = {}): Promise<void> {
    if (this.inflight) { await this.inflight; }
    const p = this.latest;
    if (!p || this.disposed) return;
    const hash = snapshotHash(p);
    if (hash === this.savedHash && !p.id.startsWith('local_')) {
      // Nothing to save, but a busy server may have left uploads waiting.
      if (opts.user || this.now() >= this.retryAt) this.startUploads(p.id, p.audioAssets || {}, !opts.user);
      return;
    }
    if (this.o.signedOut?.()) {
      await this.writeJournal();
      this.setStatus('device');
      return;
    }
    if (!opts.user && this.now() < this.retryAt) return; // backing off: the retry timer will save
    this.inflight = this.doSave(p, hash, !opts.user).finally(() => { this.inflight = null; });
    await this.inflight;
  }

  private async doSave(p: DAWProject, hash: string, background: boolean): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.setStatus('offline'); await this.writeJournal(); return; }
    this.setStatus('saving');
    const call = background ? { background: true } : undefined;
    try {
      let rec: ProjectRecord;
      if (p.id.startsWith('local_')) {
        rec = await this.o.transport.create(p, call);
        const oldId = p.id;
        const moved = { ...p, id: rec.id };
        if (this.latest && this.latest.id === oldId) this.latest = { ...this.latest, id: rec.id };
        try { await this.o.local.deleteJournal(journalKey(oldId)); } catch { /* noop */ }
        this.o.onProjectId?.(oldId, rec.id);
        this.rev = rec.rev || 1;
        this.savedHash = snapshotHash(moved);
      } else {
        rec = await this.o.transport.save(p, this.rev, call);
        this.rev = rec.rev || this.rev + 1;
        this.savedHash = hash;
      }
      this.clearBackoff();
      const id = rec.id;
      try { await this.o.local.putJournal({ key: journalKey(id), projectId: id, savedAt: Date.now(), hash: this.savedHash, baseRev: this.rev, project: toServerDaw(this.latest || p) }); } catch { /* noop */ }
      const dirty = this.latest ? snapshotHash(this.latest) !== this.savedHash : false;
      this.setStatus(dirty ? 'unsaved' : 'saved', { at: Date.now() });
      this.startUploads(id, (this.latest || p).audioAssets || {}, background);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.writeJournal();
      if (isTransientSaveError(e)) {
        this.backOff((e as { retryAfterS?: number }).retryAfterS);
        this.setStatus('waiting', { error: 'Server busy. Your work is kept on this device and saves again shortly.' });
      } else {
        this.setStatus('error', { error: msg });
      }
    }
  }

  private backOff(retryAfterS?: number): void {
    this.failures += 1;
    const wait = saveBackoffMs(this.failures, retryAfterS);
    this.retryAt = this.now() + wait;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.flush(); }, wait);
  }

  private clearBackoff(): void {
    this.failures = 0;
    this.retryAt = 0;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
  }

  /** One upload pass at a time; a pass already running picks the rest up on the next save. */
  private startUploads(projectId: string, assets: Record<string, AudioAssetMeta>, background: boolean): void {
    if (this.uploadRun || this.disposed) return;
    this.uploadRun = this.uploadPending(projectId, assets, background).finally(() => { this.uploadRun = null; });
  }

  /** Resolves when the current upload pass (if any) is done. For tests and page-hide. */
  async idle(): Promise<void> {
    if (this.inflight) await this.inflight;
    if (this.uploadRun) await this.uploadRun;
  }

  private async uploadPending(projectId: string, assets: Record<string, AudioAssetMeta>, background: boolean): Promise<void> {
    // Stock sounds are rebuilt from their id on any device, so they never upload.
    const pending = Object.values(assets).filter((a) => !a.uploaded && !isRebuildableStock(a) && !this.uploading.has(a.id));
    if (!pending.length) return;
    const done: string[] = [];
    for (const a of pending) {
      if (this.disposed) break;
      this.uploading.add(a.id);
      try {
        const stored = await this.o.local.getAudio(a.id);
        if (!stored) continue;
        const bytes = new Uint8Array(encodeWav(stored.channelData, stored.sampleRate, { bitDepth: 32 }));
        await this.o.transport.uploadAudio(projectId, a.id, bytes, undefined, { background });
        done.push(a.id);
      } catch (e) {
        // A busy server: stop here and let the backoff bring us back, rather than push the next file into it.
        if (isTransientSaveError(e)) {
          if (!this.retryTimer) this.backOff((e as { retryAfterS?: number }).retryAfterS);
          break;
        }
        // Anything else is retried on the next save.
      } finally {
        this.uploading.delete(a.id);
      }
    }
    if (done.length) this.o.onAssetsUploaded?.(done);
  }

  private setStatus(s: SaveStatus, info?: { at?: number; error?: string }) {
    this.status = s;
    this.o.onStatus?.(s, info);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.journalTimer) clearTimeout(this.journalTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.interval) clearInterval(this.interval);
  }
}

export interface LoadedProject {
  project: DAWProject;
  rev: number;
  /** True when a newer unsaved local journal replaced the server copy. */
  recovered: boolean;
}

/** Open a project: server copy, unless this device holds newer unsaved edits. */
export async function loadProject(id: string, transport: StudioTransport, local: LocalStore): Promise<LoadedProject | null> {
  let rec: ProjectRecord | null = null;
  // A session from before signing up is only on this device.
  if (!id.startsWith('local_')) { try { rec = await transport.get(id); } catch { rec = null; } }
  let journal: Awaited<ReturnType<LocalStore['getJournal']>>;
  try { journal = await local.getJournal(journalKey(id)); } catch { journal = undefined; }
  if (!rec && !journal) return null;
  const server = rec ? fromServerRecord(rec) : null;
  const serverRev = rec?.rev || 0;
  if (journal && (!server || (journal.hash !== snapshotHash(server) && journal.baseRev >= serverRev && journal.savedAt > Date.parse(rec?.updatedAt || '0')))) {
    const p = normalizeProject(journal.project, server?.title || 'Recovered Song');
    return { project: { ...p, id }, rev: serverRev, recovered: !!server };
  }
  return server ? { project: server, rev: serverRev, recovered: false } : null;
}

/** Make sure every asset's samples are available locally (IndexedDB first, then the server file). */
export async function resolveAudio(project: DAWProject, transport: StudioTransport, local: LocalStore): Promise<{ audio: Map<string, PcmAudio>; missing: string[] }> {
  const audio = new Map<string, PcmAudio>();
  const missing: string[] = [];
  for (const a of Object.values(project.audioAssets || {})) {
    try {
      const s = await local.getAudio(a.id);
      if (s) { audio.set(a.id, { channels: s.channelData, sampleRate: s.sampleRate }); continue; }
    } catch { /* fall through */ }
    if (isRebuildableStock(a)) {
      const r = await rebuildStock(a.stockId!, a.sampleRate || 48000);
      if (r) {
        const { channels } = r;
        audio.set(a.id, { channels, sampleRate: r.sampleRate });
        try { await local.putAudio({ id: a.id, projectId: project.id, name: a.name, sampleRate: r.sampleRate, channelData: channels, createdAt: Date.now() }); } catch { /* cache only */ }
        continue;
      }
    }
    try {
      const buf = await transport.downloadAudio(project.id, a.id);
      if (buf) {
        const d = decodeWav(buf);
        audio.set(a.id, d);
        try { await local.putAudio({ id: a.id, projectId: project.id, name: a.name, sampleRate: d.sampleRate, channelData: d.channels, createdAt: Date.now() }); } catch { /* cache only */ }
        continue;
      }
    } catch { /* missing */ }
    missing.push(a.id);
  }
  return { audio, missing };
}
