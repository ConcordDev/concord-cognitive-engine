// server/lib/conkay/engines/solve-cache.js
//
// What ConKay remembers of the engine runs it has already done.
//
//   - In memory: least-recently-used first out, bounded by entries AND by
//     bytes (one result may be up to 8 MB), each entry good for a day.
//   - On disk: the same results as small files under DATA_DIR, so a restart
//     or a second server process on this machine doesn't repeat a solve.
//     Bounded by files and bytes too; the oldest go first.
//
// Only PASS results are kept. Each is held as text and parsed for every
// reader, so one caller changing its copy can't change anyone else's. The
// disk is a convenience: any trouble with it means "not remembered", never a
// failed solve.
//
// The disk key also covers the CONKAY_* settings that reach a kernel (tool
// paths, recorded references), because those can change between restarts.

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

const num = (v, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? n : d; };
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** Settings, read when asked so an operator's change needs only a restart. */
export function solveCacheConfig(env = process.env) {
  const off = env.CONKAY_SOLVE_CACHE_DISK === "0" || (env.NODE_ENV === "test" && !env.CONKAY_SOLVE_CACHE_DIR);
  return {
    maxEntries: num(env.CONKAY_SOLVE_CACHE_ENTRIES, 2000),
    maxBytes: num(env.CONKAY_SOLVE_CACHE_MB, 64) * 1024 * 1024,
    ttlMs: num(env.CONKAY_SOLVE_CACHE_TTL_H, 24) * 3_600_000,
    diskDir: off ? null : env.CONKAY_SOLVE_CACHE_DIR || join(env.DATA_DIR || join(process.cwd(), "data"), "cache", "conkay-solves"),
    diskMaxFiles: num(env.CONKAY_SOLVE_CACHE_DISK_FILES, 5000),
    diskMaxBytes: num(env.CONKAY_SOLVE_CACHE_DISK_MB, 256) * 1024 * 1024,
  };
}

/** A fingerprint of the settings a kernel can see. Secrets and addresses don't change an answer, so they stay out. */
export function kernelSettingsKey(env = process.env) {
  const seen = Object.entries(env)
    .filter(([k]) => k.startsWith("CONKAY_") && !/TOKEN|RPC|SOLVE_CACHE/.test(k))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return sha(JSON.stringify(seen));
}

const FILE_RE = /^[0-9a-f]{64}\.json$/;
const SWEEP_EVERY = 100; // writes between disk tidy-ups

export function createSolveCache({ config = solveCacheConfig, now = Date.now } = {}) {
  const mem = new Map(); // key -> { text, bytes, at }, least recently used first
  let bytes = 0;
  let writes = 0;
  let sweeping = null;
  const stats = { memoryHits: 0, diskHits: 0, misses: 0, evicted: 0, joined: 0 };

  const drop = (key) => { const e = mem.get(key); if (e) { mem.delete(key); bytes -= e.bytes; } };

  function remember(key, text, at) {
    const c = config();
    const size = Buffer.byteLength(text);
    drop(key);
    if (size > c.maxBytes || c.maxEntries < 1) return;
    mem.set(key, { text, bytes: size, at });
    bytes += size;
    while (mem.size > c.maxEntries || bytes > c.maxBytes) { drop(mem.keys().next().value); stats.evicted++; }
  }

  const fileFor = (dir, key) => join(dir, `${sha(`${key}|${kernelSettingsKey()}`)}.json`);

  async function readDisk(key, c) {
    try {
      const saved = JSON.parse(await readFile(fileFor(c.diskDir, key), "utf8"));
      // The file names the solve it holds, so a stray or older file is never taken for this one.
      if (saved?.v !== 1 || saved.key !== key || saved.result?.status !== "PASS") return null;
      if (!Number.isFinite(saved.at) || now() - saved.at > c.ttlMs) return null;
      return saved;
    } catch { return null; }
  }

  /** Oldest out until the folder is within its limits; expired files go whatever the size. */
  async function sweep() {
    const c = config();
    if (!c.diskDir) return;
    const files = [];
    for (const name of await readdir(c.diskDir).catch(() => [])) {
      if (!FILE_RE.test(name)) continue;
      const path = join(c.diskDir, name);
      const s = await stat(path).catch(() => null);
      if (s) files.push({ path, size: s.size, at: s.mtimeMs });
    }
    files.sort((a, b) => b.at - a.at);
    let kept = 0, total = 0;
    for (const f of files) {
      if (now() - f.at <= c.ttlMs && kept < c.diskMaxFiles && total + f.size <= c.diskMaxBytes) { kept++; total += f.size; } else await rm(f.path, { force: true }).catch(() => {});
    }
  }

  async function writeDisk(key, result, at, c) {
    const path = fileFor(c.diskDir, key);
    const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      const text = JSON.stringify({ v: 1, key, at, result });
      if (Buffer.byteLength(text) > c.diskMaxBytes) return;
      await mkdir(c.diskDir, { recursive: true });
      await writeFile(tmp, text, { mode: 0o600 });
      await utimes(tmp, new Date(at), new Date(at));
      await rename(tmp, path); // a reader sees the whole file or none of it
    } catch { await rm(tmp, { force: true }).catch(() => {}); return; }
    if (writes++ % SWEEP_EVERY === 0 && !sweeping) {
      sweeping = sweep().catch(() => {}).finally(() => { sweeping = null; }); // the caller doesn't wait for it
    }
  }

  return {
    stats: () => ({ ...stats, entries: mem.size, bytes }),
    noteJoined: () => { stats.joined++; },
    sweep,
    /** The remembered result (a copy of its own), or null. */
    async get(key) {
      const c = config();
      const hit = mem.get(key);
      if (hit && now() - hit.at <= c.ttlMs) {
        mem.delete(key); mem.set(key, hit); // most recently used
        stats.memoryHits++;
        return JSON.parse(hit.text);
      }
      if (hit) drop(key);
      const saved = c.diskDir ? await readDisk(key, c) : null;
      if (!saved) { stats.misses++; return null; }
      remember(key, JSON.stringify(saved.result), saved.at);
      stats.diskHits++;
      return saved.result;
    },
    /** Keep a PASS result; anything else is left to be tried again. */
    async set(key, result) {
      if (result?.status !== "PASS") return;
      const c = config(), at = now();
      remember(key, JSON.stringify(result), at);
      if (c.diskDir) await writeDisk(key, result, at, c);
    },
    /** Forget what's in memory (the disk stays, as it does over a restart). */
    clear() { mem.clear(); bytes = 0; },
  };
}
