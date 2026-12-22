// server/lib/studio-project-store.js
//
// A small per-project store for Studio projects, so an autosave writes one
// project instead of the whole server state.
//
// WHY. Studio autosaves every few seconds. Each save used to call
// saveStateDebounced(), which schedules a serialize-and-write of the entire
// state snapshot (~28 MB). Worse, a save landing while a chunked snapshot was
// being written bumped the mutation counter, which makes _runAsyncStateSave
// throw the chunked work away and run one atomic JSON.stringify of the whole
// state: a multi-second event-loop stall. The admission controller then sheds
// requests and the studio shows "Server busy" or "did not respond".
//
// WHAT. persist(userId, project) writes that one project to
// DATA_DIR/studio-projects/<user>/<project>.json (temp file + rename, async,
// latest-wins per project) and does NOT touch the state mutation counter. The
// whole-state snapshot still contains studioLens exactly as before, and other
// saves keep refreshing it, so this store is an addition, never the only copy.
//
// ON BOOT. overlay() runs once after the snapshot loads. For each stored
// project it keeps whichever copy is newer by (rev, updatedAt); on a tie the
// snapshot copy stays. A tombstone removes a project only when the snapshot
// copy is not newer than the deleted one. An old snapshot with no store
// directory loads exactly as it always did.
//
// OFF SWITCH. CONCORD_STUDIO_PROJECT_STORE=0 makes persist() return false, and
// the caller falls back to the whole-state save (the old behaviour).

import fs from "fs";
import path from "path";
import crypto from "crypto";

export const STUDIO_STORE_VERSION = 1;

const hashKey = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 40);

export function studioStoreEnabled(env = process.env) {
  const v = String(env.CONCORD_STUDIO_PROJECT_STORE ?? "").trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "off");
}

/**
 * Order two copies of one project. Returns >0 when a is newer, <0 when b is
 * newer, 0 when neither is (same rev and same updatedAt).
 */
export function compareProjectCopies(a, b) {
  const ra = Number(a?.rev) || 0;
  const rb = Number(b?.rev) || 0;
  if (ra !== rb) return ra - rb;
  return String(a?.updatedAt || "").localeCompare(String(b?.updatedAt || ""));
}

/**
 * @param {object} opts
 * @param {string} opts.dir                 directory for the store
 * @param {() => boolean} [opts.canWrite]   false on a read replica or a non-owner process
 * @param {(level: string, event: string, data?: object) => void} [opts.log]
 * @param {typeof fs} [opts.fsImpl]         injectable for tests
 * @param {() => string} [opts.now]
 * @param {NodeJS.ProcessEnv} [opts.env]
 */
export function createStudioProjectStore({ dir, canWrite = () => true, log = () => {}, fsImpl = fs, now = () => new Date().toISOString(), env = process.env } = {}) {
  if (!dir) throw new Error("studio project store needs a dir");
  const fsp = fsImpl.promises;
  const enabled = studioStoreEnabled(env);
  /** key -> { running: Promise, pending: (() => object) | null } */
  const queue = new Map();
  let writes = 0;
  let failures = 0;

  const fileFor = (userId, projectId) => path.join(dir, hashKey(userId), `${hashKey(projectId)}.json`);

  async function writeEntry(file, entry) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      await fsp.writeFile(tmp, JSON.stringify(entry), "utf-8");
      await fsp.rename(tmp, file);
      writes++;
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
  }

  // Latest wins per project: while a write runs, newer calls replace the one
  // pending entry instead of queueing every autosave.
  function enqueue(userId, projectId, build, onFail) {
    const key = `${userId}\u0000${projectId}`;
    const file = fileFor(userId, projectId);
    const slot = queue.get(key);
    if (slot) { slot.pending = build; slot.onFail = onFail; return slot.done; }
    const state = { pending: build, onFail, done: null };
    state.done = (async () => {
      while (state.pending) {
        const make = state.pending;
        const fail = state.onFail;
        state.pending = null;
        try {
          await writeEntry(file, make());
        } catch (e) {
          failures++;
          log("error", "studio_project_store_write_failed", { error: String(e?.message || e) });
          try { fail?.(e); } catch (_e) { /* fallback is best effort */ }
        }
      }
      queue.delete(key);
    })();
    queue.set(key, state);
    return state.done;
  }

  return {
    get enabled() { return enabled; },
    get stats() { return { writes, failures, queued: queue.size }; },

    /** True when persist() will take saves; false means use the whole-state save. */
    accepts() { return enabled && !!canWrite(); },

    /**
     * Write one project. Returns false (and writes nothing) when the store is
     * off or this process may not write; the caller then uses the old save.
     * onFail runs if the disk write fails, so the caller can fall back too.
     */
    persist(userId, project, { onFail } = {}) {
      if (!this.accepts() || !userId || !project?.id) return false;
      enqueue(String(userId), String(project.id), () => ({
        v: STUDIO_STORE_VERSION,
        userId: String(userId),
        projectId: String(project.id),
        savedAt: now(),
        project,
      }), onFail);
      return true;
    },

    /** Record a delete so a restart does not bring an older copy back. */
    remove(userId, project, { onFail } = {}) {
      if (!this.accepts() || !userId || !project?.id) return false;
      const rev = Number(project.rev) || 0;
      const updatedAt = String(project.updatedAt || "");
      enqueue(String(userId), String(project.id), () => ({
        v: STUDIO_STORE_VERSION,
        userId: String(userId),
        projectId: String(project.id),
        savedAt: now(),
        deleted: true,
        rev,
        updatedAt,
      }), onFail);
      return true;
    },

    /** Wait for every queued write (tests and shutdown). */
    async flush() {
      while (queue.size) await Promise.all([...queue.values()].map((s) => s.done));
    },

    /** Read every stored entry. Unreadable or foreign files are skipped and logged. */
    loadAllSync() {
      const out = [];
      let users = [];
      try { users = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
      for (const u of users) {
        if (!u.isDirectory()) continue;
        let files = [];
        try { files = fsImpl.readdirSync(path.join(dir, u.name)); } catch { continue; }
        for (const f of files) {
          if (!f.endsWith(".json")) continue;
          const file = path.join(dir, u.name, f);
          try {
            const entry = JSON.parse(fsImpl.readFileSync(file, "utf-8"));
            if (!entry || entry.v !== STUDIO_STORE_VERSION || !entry.userId || !entry.projectId) throw new Error("unrecognised entry");
            if (!entry.deleted && (!entry.project || entry.project.id !== entry.projectId)) throw new Error("project id mismatch");
            out.push(entry);
          } catch (e) {
            log("warn", "studio_project_store_entry_skipped", { file: path.relative(dir, file), error: String(e?.message || e) });
          }
        }
      }
      return out;
    },

    /**
     * Apply stored entries over the loaded studio state. Only ever replaces a
     * project with a newer copy of itself, adds a project the snapshot lacks,
     * or removes one whose delete is newer than the snapshot copy.
     */
    overlay(studioState, entries = this.loadAllSync()) {
      const result = { applied: 0, added: 0, deleted: 0, kept: 0 };
      if (!studioState || !(studioState.projects instanceof Map)) return result;
      for (const e of entries) {
        let userMap = studioState.projects.get(e.userId);
        if (userMap !== undefined && !(userMap instanceof Map)) { result.kept++; continue; }
        const current = userMap ? userMap.get(e.projectId) : undefined;
        if (e.deleted) {
          if (current && compareProjectCopies(current, e) <= 0) {
            userMap.delete(e.projectId);
            result.deleted++;
          } else if (current) {
            result.kept++;
          }
          continue;
        }
        if (!current) {
          if (!userMap) { userMap = new Map(); studioState.projects.set(e.userId, userMap); }
          userMap.set(e.projectId, e.project);
          result.added++;
          continue;
        }
        if (compareProjectCopies(e.project, current) > 0) {
          userMap.set(e.projectId, e.project);
          result.applied++;
        } else {
          result.kept++;
        }
      }
      return result;
    },
  };
}

export default { createStudioProjectStore, compareProjectCopies, studioStoreEnabled };
