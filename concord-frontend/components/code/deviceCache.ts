/**
 * CC-SBX-07 under Dutch's overlay: no shared host cache. Code blobs a run needs
 * (CC-SBX-02, addressed by SHA-256) are cached on the member's own device, in
 * IndexedDB, partitioned per signed-in user, and checked on every read:
 *  - put() refuses bytes that do not hash to the address (no poisoning);
 *  - get() re-hashes and drops an entry whose bytes changed;
 *  - a different user's entry is never returned, even for the same hash;
 *  - least-recently-used entries of the same user are evicted past maxBytes.
 * The isolated runner frame has no storage (opaque origin), so this cache
 * lives in the page and hands verified bytes to the frame.
 *
 * Partitioning by user is a convenience on a shared device, not a security
 * boundary: anyone with the browser profile can read IndexedDB.
 */

export interface CacheEntry { owner: string; hash: string; bytes: Uint8Array; size: number; lastUsed: number }
export interface CacheBackend {
  get(key: string): Promise<CacheEntry | undefined>;
  put(key: string, entry: CacheEntry): Promise<void>;
  del(key: string): Promise<void>;
  list(): Promise<{ key: string; owner: string; size: number; lastUsed: number }[]>;
}

export const DEVICE_CACHE_MAX_BYTES = 200 * 1024 * 1024;
const HASH_RE = /^[0-9a-f]{64}$/;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function memoryBackend(): CacheBackend {
  const m = new Map<string, CacheEntry>();
  return {
    async get(k) { const e = m.get(k); return e ? { ...e, bytes: e.bytes.slice() } : undefined; },
    async put(k, e) { m.set(k, { ...e, bytes: e.bytes.slice() }); },
    async del(k) { m.delete(k); },
    async list() { return [...m.entries()].map(([key, e]) => ({ key, owner: e.owner, size: e.size, lastUsed: e.lastUsed })); },
  };
}

const DB = 'concord-code-device-cache';
const STORE = 'blobs';
export function indexedDbBackend(dbName = DB): CacheBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
  const req = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => open().then((db) => new Promise<T>((resolve, reject) => {
    const q = f(db.transaction(STORE, mode).objectStore(STORE));
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  }));
  return {
    get: (k) => req<CacheEntry | undefined>('readonly', (s) => s.get(k)),
    put: (k, e) => req('readwrite', (s) => s.put(e, k)).then(() => undefined),
    del: (k) => req('readwrite', (s) => s.delete(k)).then(() => undefined),
    list: async () => {
      const keys = await req<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
      const vals = await req<CacheEntry[]>('readonly', (s) => s.getAll());
      return keys.map((k, i) => ({ key: String(k), owner: vals[i].owner, size: vals[i].size, lastUsed: vals[i].lastUsed }));
    },
  };
}

export function createDeviceCache(opts: { backend: CacheBackend; userId: string; maxBytes?: number; now?: () => number }) {
  const { backend, userId } = opts;
  if (!userId) throw new TypeError('createDeviceCache: userId required');
  const maxBytes = opts.maxBytes ?? DEVICE_CACHE_MAX_BYTES;
  const now = opts.now ?? (() => Date.now());
  const keyOf = (hash: string) => `${userId}\u0000${hash}`;
  const checkHash = (hash: string) => { if (!HASH_RE.test(hash)) throw Object.assign(new Error('bad blob address'), { code: 'bad_hash' }); };

  async function evict(): Promise<number> {
    const mine = (await backend.list()).filter((e) => e.owner === userId).sort((a, b) => a.lastUsed - b.lastUsed);
    let total = mine.reduce((s, e) => s + e.size, 0);
    let n = 0;
    for (const e of mine) {
      if (total <= maxBytes) break;
      await backend.del(e.key);
      total -= e.size;
      n++;
    }
    return n;
  }

  return {
    async get(hash: string): Promise<Uint8Array | null> {
      checkHash(hash);
      const e = await backend.get(keyOf(hash));
      if (!e) return null;
      if (e.owner !== userId || e.hash !== hash || (await sha256Hex(e.bytes)) !== hash) {
        await backend.del(keyOf(hash));
        return null;
      }
      await backend.put(keyOf(hash), { ...e, lastUsed: now() });
      return e.bytes;
    },
    async put(hash: string, bytes: Uint8Array): Promise<void> {
      checkHash(hash);
      if ((await sha256Hex(bytes)) !== hash) throw Object.assign(new Error('bytes do not match their address'), { code: 'hash_mismatch' });
      if (bytes.byteLength > maxBytes) return; // too big to keep; not an error
      await backend.put(keyOf(hash), { owner: userId, hash, bytes, size: bytes.byteLength, lastUsed: now() });
      await evict();
    },
    /** Cache hit, or fetch, verify, store. A fetched blob that does not match its address is refused. */
    async getOrFetch(hash: string, fetchBytes: (hash: string) => Promise<Uint8Array>): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
      const hit = await this.get(hash);
      if (hit) return { bytes: hit, fromCache: true };
      const bytes = await fetchBytes(hash);
      await this.put(hash, bytes);
      return { bytes, fromCache: false };
    },
    evict,
  };
}
