// server/lib/studio-stems.js
//
// Split a song that's already in a studio project into vocals, drums, bass and
// other, and store each stem as a new audio file in the same project.
//
// The audio never leaves Concord: the source is the WAV the studio stored
// for the clip (routes/studio.js PUT /audio), the splitter runs here, and
// the stems are written next to it, where GET /api/studio/audio serves them.
//
// Two splitters, best first (engines/concord-stems/README.md):
//   separate.mjs  Demucs, on onnxruntime-node where that is installed. Its
//                 model file is fetched once, in the background, and used
//                 only if its checksum matches (CONCORD_STEMS_FETCH=0 stops that).
//   separate.py   Spleeter, where someone installed it. Also the fallback when
//                 Demucs can't finish a song.
// Afterwards describe.mjs reads the stems and writes <song>.breakdown.json
// beside them: tempo, bars, key, sections, chords, drum hits, notes, loops.
//
// Honest by construction: with no splitter installed, a split is refused
// with { ok:false, reason:"no_separator" } and how to install one. Nothing
// is faked; a job is "done" only when four real WAV files exist.
//
// Jobs run one at a time and at low priority, so the site keeps answering,
// and live in memory: a restart drops queued jobs, the client sees
// "job not found" and can ask again.

import crypto from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  SAFE_ID, AUDIO_USER_QUOTA, createAudioStore, studioProjectOwner, dirBytes, readWavInfo,
} from "./studio-audio-store.js";
import { isAirgapEnabled } from "./airgap.js";

export const STEM_ROLES = {
  vocals: { name: "Vocals", role: "vocal" },
  drums: { name: "Drums", role: "drums" },
  bass: { name: "Bass", role: "bass" },
  other: { name: "Music", role: "other" },
  piano: { name: "Piano", role: "keys" },
  accompaniment: { name: "Accompaniment", role: "other" },
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, "../../engines/concord-stems");
const REPO_SCRIPT = path.join(ENGINE, "separate.py");
const NODE_SCRIPT = path.join(ENGINE, "separate.mjs");
const DESCRIBE_SCRIPT = path.join(ENGINE, "describe.mjs");
/** Demucs v4 (Meta, MIT) as an ONNX file, pinned to one revision and one checksum. */
export const DEMUCS_FILE = {
  name: "htdemucs.onnx",
  url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx",
  bytes: 165_612_636,
  sha256: "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a",
};
const DEFAULT_PYTHONS = [
  "/opt/concord-stems/bin/python",
  path.join(os.homedir(), ".concord", "venvs", "stems", "bin", "python"),
];
export const DEFAULT_MODEL = "spleeter:4stems-16kHz";
const MAX_SECONDS = 15 * 60; // a 15-minute song is ~2 minutes of CPU
const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_QUEUE = 8;

/** Where the Demucs model lives once it has been fetched. */
export const demucsPath = (env = process.env) => env.CONCORD_STEMS_ONNX
  || path.join(env.CONCORD_MODELS_DIR || path.join(os.homedir(), ".concord", "models"), DEMUCS_FILE.name);

async function resolveSpleeter(env) {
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

/** Demucs runs on onnxruntime-node, which arrives with an optional dependency: a server can be without it. */
export function hasOnnx(resolve = createRequire(import.meta.url).resolve) {
  try { resolve("onnxruntime-node"); return true; } catch { return false; }
}

/** Find a splitter: Demucs when its model and runtime are here, else Spleeter, else null. */
export async function resolveSeparator(env = process.env, onnxReady = hasOnnx) {
  const spleeter = await resolveSpleeter(env);
  if (!onnxReady()) return spleeter;
  const onnx = demucsPath(env);
  try {
    if ((await fs.promises.stat(onnx)).isFile()) {
      return { node: process.execPath, script: NODE_SCRIPT, modelFile: onnx, model: "demucs:htdemucs", fallback: spleeter };
    }
  } catch { /* not fetched */ }
  return spleeter;
}

let fetching = null;
/**
 * Fetch the Demucs model if it isn't here. Resolves to its path, or null with
 * the reason logged. Only a file with the pinned checksum is ever kept.
 */
export function fetchDemucs({ env = process.env, get = globalThis.fetch, file = DEMUCS_FILE, log = console } = {}) {
  if (fetching) return fetching;
  // Air-gap: never download the model. A pre-bundled local file (below)
  // still resolves; without one the honest no_separator path applies.
  const airgap = isAirgapEnabled(env);
  fetching = (async () => {
    const to = demucsPath(env);
    try { if ((await fs.promises.stat(to)).isFile()) return to; } catch { /* fetch it */ }
    if (airgap) {
      log.warn?.("[studio-stems] air-gap: splitter model not present locally; not downloading");
      return null;
    }
    const part = `${to}.${process.pid}.part`;
    try {
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      const res = await get(file.url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
      const hash = crypto.createHash("sha256");
      let bytes = 0;
      const check = new Transform({
        transform(chunk, _enc, cb) {
          bytes += chunk.length;
          if (bytes > file.bytes) return cb(new Error("the download is bigger than the pinned file"));
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), check, fs.createWriteStream(part));
      if (hash.digest("hex") !== file.sha256) throw new Error("the download doesn't match its checksum");
      await fs.promises.rename(part, to);
      log.log?.(`[studio-stems] splitter model ready at ${to}`);
      return to;
    } catch (e) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
      log.warn?.(`[studio-stems] could not fetch the splitter model: ${e?.message || e}`);
      return null;
    }
  })().finally(() => { fetching = null; });
  return fetching;
}

const mayFetch = (env = process.env) => env.CONCORD_STEMS_FETCH !== "0" && env.NODE_ENV !== "test" && !isAirgapEnabled(env) && hasOnnx();

export const NO_SEPARATOR_DETAIL =
  "No stem splitter is ready on this server yet. It fetches one by itself when it can reach the internet; "
  + "otherwise run engines/concord-stems/install.sh, or set CONCORD_STEMS_PYTHON to a Python that has spleeter 2.4.2.";

/** Run one of the engine's programs: reports its progress lines and resolves to its last JSON line. */
export function runTool(cmd, args, { env, timeoutMs, onProgress, failed }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let rest = "";
    let errors = "";
    let result = null;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    const line = (text) => {
      if (!text.startsWith("{")) return;
      try {
        const o = JSON.parse(text);
        if (typeof o.progress === "number") onProgress?.(o.progress); else result = o;
      } catch { /* not ours */ }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => { const lines = (rest + d).split("\n"); rest = lines.pop(); lines.forEach((l) => line(l.trim())); });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => { errors = (errors + d).slice(-400); });
    let settled = false;
    const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); resolve(r); };
    child.on("error", (e) => finish({ ok: false, reason: failed, detail: e.message }));
    child.on("close", () => {
      line(rest.trim());
      if (timedOut) return finish({ ok: false, reason: "timeout", detail: "" });
      return finish(result || { ok: false, reason: failed, detail: errors });
    });
  });
}

/** Run the splitter; resolves to its JSON result. */
export function spawnSeparator(sep, { input, outDir, timeoutMs, onProgress }) {
  if (sep.node) {
    return runTool(sep.node, [sep.script, input, outDir, "--model", sep.modelFile], { env: process.env, timeoutMs, onProgress, failed: "separator_failed" });
  }
  // Spleeter keeps its weights in MODEL_PATH; install.sh puts them beside the venv.
  const env = {
    ...process.env, PYTHONUNBUFFERED: "1", TF_CPP_MIN_LOG_LEVEL: "3",
    MODEL_PATH: process.env.CONCORD_STEMS_MODELS || path.resolve(path.dirname(sep.python), "..", "pretrained_models"),
  };
  return runTool(sep.python, ["-I", sep.script, input, outDir, "--model", sep.model], { env, timeoutMs, failed: "separator_failed" });
}

/** Read the split stems: tempo, bars, key, sections, chords, drums, notes and loops. */
export function spawnDescriber(files, { timeoutMs, onProgress }) {
  return runTool(process.execPath, [DESCRIBE_SCRIPT, ...files], { env: process.env, timeoutMs, onProgress, failed: "describe_failed" });
}

/**
 * createStemService({ audioRoot?, getState?, separator?, run?, describe?, now? })
 *  - separator: () => { python, script, model } | null, or a promise of one  (defaults to resolveSeparator)
 *  - run: (sep, { input, outDir, timeoutMs, onProgress }) => Promise<result>  (tests inject a fake)
 *  - describe: (stemFiles, { timeoutMs, onProgress }) => Promise<{ ok, anatomy }>  (left out with an injected run)
 */
export function createStemService(opts = {}) {
  const store = createAudioStore(opts.audioRoot);
  const getState = opts.getState || (() => globalThis._concordSTATE?.studioLens);
  const quota = Number.isFinite(opts.quota) ? opts.quota : AUDIO_USER_QUOTA;
  const separator = opts.separator || (() => resolveSeparator());
  const run = opts.run || spawnSeparator;
  const describe = opts.describe || (opts.run ? null : spawnDescriber);
  const wantModel = opts.wantModel || (() => { if (!opts.separator && mayFetch()) void fetchDemucs(); });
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
      ...(j.state === "running" ? { stage: j.stage, progress: j.progress } : {}),
      ...(j.state === "done" ? { stems: j.stems, seconds: j.seconds, breakdown: j.breakdown } : {}),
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
      const step = (stage) => { j.stage = stage; j.progress = 0; };
      const onProgress = (p) => { j.progress = Math.max(j.progress || 0, Math.min(1, Math.round(p * 100) / 100)); };
      // Demucs takes about half the song's length on four cores, Spleeter a sixth; leave room for a slow, busy box.
      const timeoutMs = Math.ceil(info.duration * (sep.node ? 6000 : 1000)) + 180_000;
      step("splitting");
      let r = await run(sep, { input, outDir: tmp, timeoutMs, onProgress });
      if (!r?.ok && sep.fallback && r?.reason !== "bad_input") {
        console.warn(`[studio-stems] ${sep.model} failed (${r?.reason}: ${String(r?.detail || "").slice(0, 200)}); using ${sep.fallback.model}`);
        j.model = sep.fallback.model;
        step("splitting");
        r = await run(sep.fallback, { input, outDir: tmp, timeoutMs, onProgress });
      }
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
      // Reading the song is a bonus on top of the stems: if it fails, they still arrive.
      let anatomy = null;
      if (describe) {
        step("reading");
        const d = await describe(made.map((m) => m.file), { timeoutMs: Math.ceil(info.duration * 2000) + 120_000, onProgress });
        if (d?.ok && d.anatomy) anatomy = d.anatomy;
        else console.warn(`[studio-stems] could not read the split song: ${d?.reason}: ${String(d?.detail || "").slice(0, 200)}`);
      }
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
      if (anatomy) {
        const doc = { ...anatomy, assetId: j.assetId, model: j.model, madeAt: now(), stems: Object.fromEntries(j.stems.map((x) => [x.stem, x.assetId])) };
        await fs.promises.writeFile(path.join(projectDir, `${j.assetId}.breakdown.json`), JSON.stringify(doc));
      }
      j.breakdown = !!anatomy;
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
    if (!sep?.node) wantModel();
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

  /** The saved breakdown of a song in this project: everything describe.mjs read out of it. */
  async function breakdown({ userId, projectId, assetId }) {
    if (!SAFE_ID.test(String(projectId || "")) || !SAFE_ID.test(String(assetId || ""))) {
      return { ok: false, reason: "bad_id", detail: "projectId and assetId are required" };
    }
    const owner = studioProjectOwner(userId, projectId, getState());
    if (!owner) return { ok: false, reason: "not_found", detail: "project not found" };
    try {
      return { ok: true, breakdown: JSON.parse(await fs.promises.readFile(path.join(store.projectDir(owner, projectId), `${assetId}.breakdown.json`), "utf8")) };
    } catch { return { ok: false, reason: "no_breakdown", detail: "This song hasn't been broken down yet. Split it first." }; }
  }

  /** Whether a split can run here at all, for the UI. */
  async function available() {
    const sep = await separator();
    if (!sep?.node) wantModel();
    return sep ? { ok: true, model: sep.model } : { ok: false, reason: "no_separator", detail: NO_SEPARATOR_DETAIL };
  }

  return { start, status, breakdown, available, _jobs: jobs };
}

let shared = null;
export function stemService() {
  if (!shared) shared = createStemService();
  return shared;
}
