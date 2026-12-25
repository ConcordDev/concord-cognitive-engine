/** Real StudioTransport: lens actions for projects/versions, REST for audio files. */

import { api, lensRun } from '@/lib/api/client';
import { GUEST_BLOCKED_MESSAGE } from '@/lib/guest-bridge';
import { needsAccount } from './signed-out';
import type { DAWProject } from './types';
import { toServerDaw, UPLOAD_CHUNK_BYTES, type ProjectRecord, type SaveCallOptions, type StudioTransport, type VersionMeta } from './persistence';
import { putAudio, getAudio, putJournal, getJournal, deleteJournal } from './audio-store';
import type { LocalStore } from './persistence';

/** A failed studio call. `status` is the HTTP status (0 = no response) so the saver can tell "busy, try later" from a refusal. */
export class StudioCallError extends Error {
  readonly status?: number;
  readonly retryAfterS?: number;
  constructor(message: string, status?: number, retryAfterS?: number) {
    super(message);
    this.name = 'StudioCallError';
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}

async function run<T>(action: string, input: Record<string, unknown>, opts: SaveCallOptions = {}): Promise<T> {
  if (needsAccount(action)) throw new StudioCallError(GUEST_BLOCKED_MESSAGE, 401);
  const r = opts.background
    ? await lensRun<T>({ domain: 'studio', action, input, background: true })
    : await lensRun<T>('studio', action, input);
  if (!r.data.ok || r.data.result == null) throw new StudioCallError(r.data.error || `studio.${action} failed`, r.data.status, r.data.retryAfterS);
  return r.data.result;
}

/** Tries per upload chunk before the upload gives up until the next save. */
export const UPLOAD_CHUNK_TRIES = 3;

function statusOf(e: unknown): number | undefined {
  const s = (e as { statusCode?: unknown; status?: unknown; response?: { status?: unknown } } | null);
  const v = s?.statusCode ?? s?.response?.status ?? s?.status;
  return typeof v === 'number' ? v : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PUT one upload chunk, retrying a busy or dropped request a couple of times with a growing pause. */
export async function putChunkWithRetry(
  put: () => Promise<unknown>,
  { tries = UPLOAD_CHUNK_TRIES, baseDelayMs = 2000, wait = sleep }: { tries?: number; baseDelayMs?: number; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await put();
      return;
    } catch (e) {
      const status = statusOf(e);
      const transient = status === undefined || [0, 408, 429, 502, 503, 504].includes(status);
      if (!transient || attempt >= tries) {
        throw new StudioCallError(e instanceof Error ? e.message : String(e), status);
      }
      await wait(baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

function meta(p: DAWProject) {
  const name = (p.title || '').trim();
  if (!name) throw new Error('Song title is required.');
  if (!Number.isFinite(p.bpm) || p.bpm < 30 || p.bpm > 300) throw new Error('Tempo must be a number from 30 to 300.');
  return { name: name.slice(0, 80), bpm: p.bpm, key: p.key, scale: p.scale, genre: p.genre, timeSignature: p.timeSignature };
}

export const studioTransport: StudioTransport = {
  async create(p, opts) {
    const r = await run<{ project: ProjectRecord }>('project-create', { ...meta(p), daw: toServerDaw(p) }, opts);
    return r.project;
  },
  async save(p, baseRev, opts) {
    const r = await run<{ project: ProjectRecord }>('project-save', { id: p.id, ...meta(p), daw: { ...toServerDaw(p), id: p.id }, baseRev }, opts);
    return r.project;
  },
  async get(id) {
    try {
      const r = await run<{ project: ProjectRecord }>('project-get', { id });
      return r.project;
    } catch (e) {
      if (/not found/i.test(String((e as Error).message))) return null;
      throw e;
    }
  },
  async list() {
    const r = await run<{ projects: ProjectRecord[] }>('project-list', {});
    return r.projects || [];
  },
  async delete(id) {
    await run('project-delete', { id });
  },
  async versions(id) {
    const r = await run<{ versions: VersionMeta[] }>('project-versions', { id });
    return r.versions || [];
  },
  async snapshot(id, label) {
    const r = await run<{ version: VersionMeta }>('project-snapshot', { id, label });
    return r.version || null;
  },
  async restore(id, versionId) {
    const r = await run<{ project: ProjectRecord }>('project-version-restore', { id, versionId });
    return r.project || null;
  },
  async uploadAudio(projectId, assetId, bytes, onProgress, opts) {
    const total = bytes.byteLength;
    const url = `/api/studio/audio/${encodeURIComponent(projectId)}/${encodeURIComponent(assetId)}`;
    for (let off = 0; off < total; off += UPLOAD_CHUNK_BYTES) {
      const chunk = bytes.subarray(off, Math.min(total, off + UPLOAD_CHUNK_BYTES));
      // A chunk is safe to resend: the server writes it at its offset (offset 0 starts the file over).
      await putChunkWithRetry(() => api.put(url, chunk, {
        params: { offset: off, total },
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 120000,
        transformRequest: [(d) => d],
        concordBackground: opts?.background === true,
      }));
      onProgress?.(Math.min(1, (off + chunk.byteLength) / total));
    }
  },
  async downloadAudio(projectId, assetId) {
    try {
      const r = await api.get(`/api/studio/audio/${encodeURIComponent(projectId)}/${encodeURIComponent(assetId)}`, { responseType: 'arraybuffer', timeout: 120000 });
      return r.data as ArrayBuffer;
    } catch {
      return null;
    }
  },
};

export const browserLocalStore: LocalStore = { putAudio, getAudio, putJournal, getJournal, deleteJournal };

export interface LibraryItem {
  id: string;
  title: string;
  kind: string;
  bpm: number | null;
  key: string | null;
  url: string | null;
}

export async function browseMusicLibrary(kind?: string, q?: string): Promise<LibraryItem[]> {
  try {
    const r = await run<{ items: LibraryItem[] }>('library-browse', { kind, q, limit: 100 });
    return r.items || [];
  } catch {
    return [];
  }
}

/** A sound somebody's agent chose for this song, waiting to be placed. */
export interface WaitingSound {
  id: string;
  /** "rec:grand-piano", "drums:kit-rock", "groove:house", "house:bass" or "fx:rain-steady". */
  sound: string;
  kind: 'instrument' | 'kit' | 'groove' | 'part' | 'effect';
  name: string;
  /** Counted from 1. */
  bar: number;
  bars?: number;
  /** `start` counts beats from the bar. */
  notes?: Array<{ pitch: number; start: number; length: number; velocity: number }>;
}

/** What is waiting for a song. `placed` tells the server which ones are in it and saved. */
export async function soundQueue(projectId: string, placed: string[] = []): Promise<WaitingSound[]> {
  return (await run<{ waiting: WaitingSound[] }>('sound-queue', { projectId, ...(placed.length ? { placed } : {}) }, { background: true })).waiting || [];
}
