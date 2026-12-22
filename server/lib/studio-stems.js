// server/lib/studio-stems.js
//
// Split a song that's already in a studio project into vocals, drums, bass and
// other, and store each stem as a new audio file in the same project.
//
// The audio never leaves Concord: the source is the WAV the studio stored
// for the clip (routes/studio.js PUT /audio), the splitter runs here
// (engines/concord-stems/separate.py, Spleeter, MIT code and weights), and
// the stems are written next to it, where GET /api/studio/audio serves them.
//
// Honest by construction: with no splitter installed, a split is refused
// with { ok:false, reason:"no_separator" } and how to install one. Nothing
// is faked; a job is "done" only when four real WAV files exist.
//
// Jobs run one at a time (a split takes ~20 s of CPU per 2½ minutes of
// audio), and live in memory: a restart drops queued jobs, the client sees
// "job not found" and can ask again.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  SAFE_ID, AUDIO_USER_QUOTA, createAudioStore, studioProjectOwner, dirBytes, readWavInfo,
} from "./studio-audio-store.js";

export const STEM_ROLES = {
  vocals: { name: "Vocals", role: "vocal" },
  drums: { name: "Drums", role: "drums" },
  bass: { name: "Bass", role: "bass" },
  other: { name: "Other", role: "other" },
  piano: { name: "Piano", role: "keys" },
  accompaniment: { name: "Accompaniment", role: "other" },
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_SCRIPT = path.resolve(HERE, "../../engines/concord-stems/separate.py");
const DEFAULT_PYTHONS = [
  "/opt/concord-stems/bin/python",
  path.join(os.homedir(), ".concord", "venvs", "stems", "bin", "python"),
];
export const DEFAULT_MODEL = "spleeter:4stems-16kHz";
const MAX_SECONDS = 15 * 60; // a 15-minute song is ~2 minutes of CPU
const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_QUEUE = 8;

/** Find the splitter: CONCORD_STEMS_PYTHON, else a known venv. Null when none is installed. */
export async function resolveSeparator(env = process.env) {
  const script = env.CONCORD_STEMS_SCRIPT || REPO_SCRIPT;
  const candidates = env.CONCORD_STEMS_PYTHON ? [env.CONCORD_STEMS_PYTHON] : DEFAULT_PYTHONS;
  let python = null;
  for (const p of candidates) {
    try { if ((await fs.promises.stat(p)).isFile()) { python = p; break; } } catch { /* not there */ }
  }
  if (!python) return null;
  try { await fs.promises.access(script); } catch { return null; }
  return { python, script, model: env.CONCORD_STEMS_MODEL || DEFAULT_MODEL };
}

export const NO_SEPARATOR_DETAIL =
  "No stem splitter is installed on this server. Run engines/concord-stems/install.sh, "
  + "or set CONCORD_STEMS_PYTHON to a Python that has spleeter 2.4.2.";

/** Run separate.py; resolves to its JSON result. */
export function spawnSeparator(sep, { input, outDir, timeoutMs }) {
  return new Promise((resolve) => {
    // Spleeter keeps its weights in MODEL_PATH; install.sh puts them beside the venv.
    const env = {
      ...process.env, PYTHONUNBUFFERED: "1", TF_CPP_MIN_LOG_LEVEL: "3",
      MODEL_PATH: process.env.CONCORD_STEMS_MODELS || path.resolve(path.dirname(sep.python), "..", "pretrained_models"),
    };
    execFile(sep.python, ["-I", sep.script, input, outDir, "--model", sep.model], {
      timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env,
    }, (err, stdout, stderr) => {
      const lines = String(stdout || "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
      for (let i = lines.length - 1; i >= 0; i--) {
        try { return resolve(JSON.parse(lines[i])); } catch { /* next */ }
      }
      resolve({
        ok: false,
        reason: err?.killed ? "timeout" : "separator_failed",
        detail: String(stderr || err?.message || "").slice(-400),
      });
    });
  });
}

/**
 * createStemService({ audioRoot?, getState?, separator?, run?, now? })
 *  - separator: () => { python, script, model } | null, or a promise of one  (defaults to resolveSeparator)
 *  - run: (sep, { input, outDir, timeoutMs }) => Promise<result>  (tests inject a fake)
 */
export function createStemService(opts = {}) {
  const store = createAudioStore(opts.audioRoot);
  const getState = opts.getState || (() => globalThis._concordSTATE?.studioLens);
  const quota = Number.isFinite(opts.quota) ? opts.quota : AUDIO_USER_QUOTA;
  const separator = opts.separator || (() => resolveSeparator());
  const run = opts.run || spawnSeparator;
  const now = opts.now || (() => Date.now());
  const jobs = new Map();
  const queue = [];
  let running = null;

  function prune() {
    const cutoff = now() - JOB_TTL_MS;
    for (const [id, j] of jobs) {
      if ((j.state === "done" || j.state === "failed") && j.finishedAt < cutoff) jobs.delete(id);
    }
  }

  function publicJob(j) {
    const ahead = j.state === "queued" ? queue.indexOf(j.id) + (running ? 1 : 0) : 0;
    return {
      jobId: j.id, projectId: j.projectId, assetId: j.assetId, state: j.state,
      model: j.model, queuePosition: ahead, createdAt: j.createdAt,
      ...(j.state === "done" ? { stems: j.stems, seconds: j.seconds } : {}),
      ...(j.state === "failed" ? { reason: j.reason, detail: j.detail } : {}),
    };
  }

  function fail(j, reason, detail) {
    j.state = "failed"; j.reason = reason; j.detail = detail || ""; j.finishedAt = now();
  }

  async function work(j) {
    const sep = await separator();
    if (!sep) return fail(j, "no_separator", NO_SEPARATOR_DETAIL);
    const input = store.assetPath(j.ownerUserId, j.projectId, j.assetId);
    const info = readWavInfo(input);
    if (!info) return fail(j, "source_missing", "The song's audio isn't on the server yet.");
    const projectDir = store.projectDir(j.ownerUserId, j.projectId);
    // Measured before the temp folder exists: the temp folder sits inside the
    // user's folder, so measuring after the split would count the stems twice.
    const usedBefore = await dirBytes(store.userDir(j.ownerUserId));
    if (usedBefore >= quota) return fail(j, "quota", "audio storage quota reached");
    const tmp = store.under(path.relative(store.root, projectDir), `.stems-${j.id}`);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      // ~1 s of CPU per 6 s of audio measured; allow 1 s per 1 s plus model load.
      const timeoutMs = Math.max(120_000, Math.ceil(info.duration * 1000) + 120_000);
      const r = await run(sep, { input, outDir: tmp, timeoutMs });
      if (!r || !r.ok || !r.stems || typeof r.stems !== "object") {
        return fail(j, r?.reason || "separator_failed", r?.detail || "");
      }
      const made = [];
      let bytes = 0;
      for (const [stem, file] of Object.entries(r.stems)) {
        if (!STEM_ROLES[stem]) continue;
        // Only accept files inside our own temp folder.
        const resolved = path.resolve(String(file));
        if (path.dirname(resolved) !== tmp) return fail(j, "separator_failed", `unexpected output path for ${stem}`);
        const wav = readWavInfo(resolved);
        if (!wav || wav.frames <= 0) return fail(j, "separator_failed", `${stem} is not a WAV`);
        const size = (await fs.promises.stat(resolved)).size;
        bytes += size;
        made.push({ stem, file: resolved, wav, size });
      }
      if (made.length < 2) return fail(j, "separator_failed", "the splitter returned no stems");
      if (usedBefore + bytes > quota) return fail(j, "quota", "audio storage quota reached");
      const tag = j.id.slice(-8);
      j.stems = made.map(({ stem, file, wav, size }) => {
        const assetId = `${j.assetId}`.slice(0, 64) + `-${stem}-${tag}`;
        fs.renameSync(file, store.assetPath(j.ownerUserId, j.projectId, assetId));
        return {
          stem, assetId, name: STEM_ROLES[stem].name, role: STEM_ROLES[stem].role,
          sampleRate: wav.sampleRate, channels: wav.channels, duration: wav.duration,
          frames: wav.frames, bytes: size, // a rename keeps the size
        };
      });
      j.seconds = typeof r.seconds === "number" ? r.seconds : undefined;
      j.state = "done"; j.finishedAt = now();
    } catch (e) {
      fail(j, "separator_failed", e?.message || String(e));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  async function pump() {
    if (running) return;
    const id = queue.shift();
    if (!id) return;
    const j = jobs.get(id);
    if (!j) return pump();
    running = j;
    j.state = "running"; j.startedAt = now();
    try { await work(j); } finally {
      running = null;
      setImmediate(pump);
    }
  }

  /** Start a split. Resolves to { ok, job } or { ok:false, reason, detail }. */
  async function start({ userId, projectId, assetId }) {
    prune();
    if (!SAFE_ID.test(String(projectId || "")) || !SAFE_ID.test(String(assetId || ""))) {
      return { ok: false, reason: "bad_id", detail: "projectId and assetId are required" };
    }
    const owner = studioProjectOwner(userId, projectId, getState());
    if (!owner) return { ok: false, reason: "not_found", detail: "project not found" };
    const sep = await separator();
    if (!sep) return { ok: false, reason: "no_separator", detail: NO_SEPARATOR_DETAIL };
    const info = readWavInfo(store.assetPath(owner, projectId, assetId));
    if (!info) {
      return { ok: false, reason: "source_missing", detail: "The song's audio isn't on the server yet. Wait for the project to finish saving, then try again." };
    }
    if (info.duration > MAX_SECONDS) {
      return { ok: false, reason: "too_long", detail: `Songs up to ${MAX_SECONDS / 60} minutes can be split.` };
    }
    // Same song already splitting or split by this user: hand back that job.
    for (const j of jobs.values()) {
      if (j.ownerUserId === owner && j.projectId === projectId && j.assetId === assetId && j.requestedBy === userId
          && (j.state === "queued" || j.state === "running" || j.state === "done")) {
        return { ok: true, job: publicJob(j) };
      }
    }
    if (queue.length >= MAX_QUEUE) return { ok: false, reason: "busy", detail: "The splitter is busy. Try again in a minute." };
    const j = {
      id: `stm_${crypto.randomBytes(9).toString("base64url")}`,
      ownerUserId: owner, requestedBy: userId, projectId, assetId,
      model: sep.model, state: "queued", createdAt: now(), duration: info.duration,
    };
    jobs.set(j.id, j);
    queue.push(j.id);
    setImmediate(pump);
    return { ok: true, job: publicJob(j) };
  }

  /** Read a job. Only the person who asked (or the project's owner) can see it. */
  function status({ userId, jobId }) {
    const j = jobs.get(String(jobId || ""));
    if (!j || (j.requestedBy !== userId && j.ownerUserId !== userId)) {
      return { ok: false, reason: "not_found", detail: "job not found" };
    }
    return { ok: true, job: publicJob(j) };
  }

  /** Whether a split can run here at all, for the UI. */
  async function available() {
    const sep = await separator();
    return sep ? { ok: true, model: sep.model } : { ok: false, reason: "no_separator", detail: NO_SEPARATOR_DETAIL };
  }

  return { start, status, available, _jobs: jobs };
}

let shared = null;
export function stemService() {
  if (!shared) shared = createStemService();
  return shared;
}
