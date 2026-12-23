// Concord Local Tier 1 — grant persistence across visits (Chrome/Edge).
//
// FileSystemDirectoryHandle is structured-cloneable, so a grant can be
// stored in IndexedDB and restored next visit. The handle alone is
// NOT permission: the browser re-asks per session, queryPermission()
// reports granted/prompt/denied without a gesture, and
// requestPermission() only works from a user gesture — so restore
// produces three honest states, never a silent re-grant:
//
//   ready            queryPermission = granted → workspace usable now
//   needs-reconnect  queryPermission = prompt → UI shows
//                    "Reconnect folder"; the click is the gesture
//                    requestPermission needs
//   stale            malformed record, dead handle, or denied →
//                    deleted from the store, named in the report
//
// Nothing here widens a grant: the stored mode is restored as-is, and
// reconnect asks for exactly the permission that mode needs
// (readwrite only for read+write).

import { isLocalDirHandle, type LocalDirHandle } from "./handles";
import type { GrantMode } from "./workspace";

export interface StoredGrantRecord {
  id: string;
  name: string;
  mode: GrantMode;
  handle: LocalDirHandle;
  savedAt: number;
  lastSeenAt: number;
}

/** Storage backend seam: real IndexedDB in the browser, memory in tests. */
export interface GrantStoreBackend {
  /** True when records survive reload (IndexedDB); false = session memory. */
  persistent: boolean;
  put(record: StoredGrantRecord): Promise<void>;
  getAll(): Promise<unknown[]>;
  delete(id: string): Promise<void>;
}

const MODES: GrantMode[] = ["read", "read+propose", "read+write"];

/** Pure record validation — anything malformed is stale, never trusted. */
export function validateStoredGrant(raw: unknown): StoredGrantRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 200) return null;
  if (typeof r.name !== "string" || r.name.length === 0 || r.name.length > 500) return null;
  if (!MODES.includes(r.mode as GrantMode)) return null;
  if (!isLocalDirHandle(r.handle)) return null;
  // The handle's own name is what reconnect binds to; it must be a
  // sane display string, not a control/bidi spoof.
  const handleName = (r.handle as LocalDirHandle).name;
  if (!handleName || handleName.length > 200
    || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(handleName)) return null;
  return {
    id: r.id,
    name: r.name,
    mode: r.mode as GrantMode,
    handle: r.handle,
    savedAt: typeof r.savedAt === "number" && Number.isFinite(r.savedAt) ? r.savedAt : 0,
    lastSeenAt: typeof r.lastSeenAt === "number" && Number.isFinite(r.lastSeenAt) ? r.lastSeenAt : 0,
  };
}

export function permissionModeFor(mode: GrantMode): "read" | "readwrite" {
  return mode === "read+write" ? "readwrite" : "read";
}

export type PermissionState = "granted" | "prompt" | "denied" | "unknown" | "error";

/**
 * Permission probe WITHOUT a gesture (queryPermission only). "unknown"
 * = the handle offers no probe (mock / older browser): the handle
 * itself is the grant. Never calls requestPermission — that requires
 * a user gesture and belongs to reconnectGrant().
 */
export async function probePermission(
  handle: LocalDirHandle,
  mode: GrantMode,
): Promise<PermissionState> {
  if (typeof handle.queryPermission !== "function") return "unknown";
  try {
    const state = await handle.queryPermission({ mode: permissionModeFor(mode) });
    return state === "granted" || state === "prompt" || state === "denied"
      ? state
      : "error";
  } catch {
    return "error";
  }
}

/**
 * Reconnect a restored grant. MUST be called from a user gesture (the
 * "Reconnect folder" click): requestPermission throws / auto-denies
 * without one. Returns the resulting state; the caller cleans up the
 * stored record on "denied".
 */
export async function reconnectGrant(record: StoredGrantRecord): Promise<PermissionState> {
  const probed = await probePermission(record.handle, record.mode);
  if (probed === "granted" || probed === "unknown") return probed;
  if (probed === "denied" || probed === "error") return probed;
  if (typeof record.handle.requestPermission !== "function") return "denied";
  try {
    const state = await record.handle.requestPermission({
      mode: permissionModeFor(record.mode),
    });
    return state === "granted" ? "granted" : state === "denied" ? "denied" : "prompt";
  } catch {
    return "error";
  }
}

export interface RestoreReport {
  /** Permission already granted: usable immediately. */
  ready: StoredGrantRecord[];
  /** Permission needs the user's click: show "Reconnect folder". */
  needsReconnect: StoredGrantRecord[];
  /** Malformed/denied/dead records, already deleted from the store. */
  staleRemoved: { id: string | null; name: string | null; reason: string }[];
  /** False when IndexedDB is unavailable (records were session memory). */
  persistent: boolean;
}

/**
 * Load stored grants, classify by permission state, and delete stale
 * ones (malformed, denied, erroring probe). Prompt-state records are
 * kept for the reconnect UI; ready records get lastSeenAt refreshed.
 */
export async function restoreStoredGrants(
  store: GrantStoreBackend,
  now: () => number = () => Date.now(),
): Promise<RestoreReport> {
  const report: RestoreReport = {
    ready: [],
    needsReconnect: [],
    staleRemoved: [],
    persistent: store.persistent,
  };
  let rawAll: unknown[];
  try {
    rawAll = await store.getAll();
  } catch {
    return report; // store unreadable: no grants claimed, nothing invented
  }
  const seenIds = new Set<string>();
  for (const raw of rawAll) {
    const validated = validateStoredGrant(raw);
    // Duplicate ids: first wins. A later record with the same id
    // must not shadow the reconnect target (map overwrite in the
    // panel would reconnect a different folder than labelled).
    // Not deleted from the store: keyed by id, deleting would kill
    // the legitimate first record too.
    if (validated && seenIds.has(validated.id)) {
      report.staleRemoved.push({
        id: validated.id, name: validated.handle.name,
        reason: "duplicate stored grant id",
      });
      continue;
    }
    if (validated) seenIds.add(validated.id);
    // Bind the display name to the handle itself: a stored record
    // must not relabel which folder Reconnect will re-grant.
    const record = validated
      ? { ...validated, name: validated.handle.name || validated.name }
      : null;
    if (!record) {
      const r = (raw ?? {}) as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : null;
      if (id) await store.delete(id).catch(() => undefined);
      report.staleRemoved.push({
        id,
        name: typeof r.name === "string" ? r.name : null,
        reason: "stored grant was malformed",
      });
      continue;
    }
    const state = await probePermission(record.handle, record.mode);
    if (state === "granted" || state === "unknown") {
      const refreshed = { ...record, name: record.handle.name || record.name, lastSeenAt: now() };
      await store.put(refreshed).catch(() => undefined);
      report.ready.push(refreshed);
    } else if (state === "prompt") {
      report.needsReconnect.push(record);
    } else {
      // denied / error: the folder is revoked or gone. Clean up rather
      // than offering a reconnect that cannot succeed.
      await store.delete(record.id).catch(() => undefined);
      report.staleRemoved.push({
        id: record.id,
        name: record.name,
        reason: state === "denied" ? "browser permission denied" : "stored handle no longer works",
      });
    }
  }
  return report;
}

// ── Backends ──────────────────────────────────────────────────────────

export function createMemoryGrantStore(): GrantStoreBackend {
  const records = new Map<string, StoredGrantRecord>();
  return {
    persistent: false,
    async put(record) {
      records.set(record.id, record);
    },
    async getAll() {
      return [...records.values()];
    },
    async delete(id) {
      records.delete(id);
    },
  };
}

const DB_NAME = "concord-local";
const DB_VERSION = 1;
const STORE_NAME = "folder-grants";

interface IdbRequestLike<T> {
  result: T;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}
interface IdbStoreLike {
  put(value: unknown): IdbRequestLike<unknown>;
  getAll(): IdbRequestLike<unknown[]>;
  delete(key: string): IdbRequestLike<unknown>;
}
interface IdbDbLike {
  transaction(name: string, mode: string): { objectStore(name: string): IdbStoreLike };
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, opts: { keyPath: string }): unknown;
  close(): void;
}
interface IdbFactoryLike {
  open(name: string, version: number): IdbRequestLike<IdbDbLike> & {
    onupgradeneeded: (() => void) | null;
  };
}

function idbRequest<T>(req: IdbRequestLike<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

/**
 * IndexedDB backend. The handle rides structured clone (the platform
 * feature this tier relies on); a browser that cannot clone handles
 * rejects the put, and callers label persistence unavailable rather
 * than pretending the grant will survive reload.
 */
export function createIndexedDbGrantStore(factory?: IdbFactoryLike): GrantStoreBackend {
  const idb =
    factory ??
    (globalThis as { indexedDB?: IdbFactoryLike }).indexedDB;
  let dbPromise: Promise<IdbDbLike> | null = null;
  const open = (): Promise<IdbDbLike> => {
    if (!idb) return Promise.reject(new Error("IndexedDB unavailable"));
    dbPromise ??= new Promise<IdbDbLike>((resolve, reject) => {
      const req = idb.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    });
    return dbPromise;
  };
  const store = async (mode: "readonly" | "readwrite"): Promise<IdbStoreLike> => {
    const db = await open();
    return db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
  };
  return {
    persistent: Boolean(idb),
    async put(record) {
      await idbRequest((await store("readwrite")).put(record));
    },
    async getAll() {
      return idbRequest((await store("readonly")).getAll());
    },
    async delete(id) {
      await idbRequest((await store("readwrite")).delete(id));
    },
  };
}

export function grantStoreAvailable(): boolean {
  return typeof (globalThis as { indexedDB?: unknown }).indexedDB !== "undefined";
}
