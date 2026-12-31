// server/domains/studio.js
//
// Content-engine bridge: publish-as-adaptive-music takes a studio
// project (tracks + clips + effects) + a client-bounced reference
// stem (audio bytes), persists both to the substrate, and makes the
// combined manifest available to the frontend AdaptiveMusicBridge as
// a per-region adaptive-music DTU. Per CLAUDE.md "music DTU → soundscape"
// pattern, but for a richer manifest than a single stem.

import { guardAnonWrites } from "../lib/lens-authz.js";
import crypto from "node:crypto";
import fs from "node:fs";
import * as fsp from "node:fs/promises";
import path from "node:path";
import { stemService } from "../lib/studio-stems.js";
import { MAX_WAITING, browseSounds, findSound, readAddition } from "../lib/studio-sounds.js";
import { changeBrief, isSongChange, readSongBrief } from "../lib/song-brief.js";
import { writeSong } from "../lib/song-writer.js";

const ADAPTIVE_REGIONS = new Set([
  "tavern", "archive", "forge", "market", "tower",
  "plaza", "wilderness", "arena", "underground",
]);
const ADAPTIVE_INTENSITIES = new Set(["ambient", "active", "battle"]);
const STUDIO_AUDIO_MAX_BYTES = 20 * 1024 * 1024; // 20 MB

const STUDIO_DATA_DIR = process.env.DATA_DIR
  || (fs.existsSync("/workspace/concord-data") ? "/workspace/concord-data" : path.join(process.cwd(), "data"));
const STUDIO_LENS_ROOT = path.join(STUDIO_DATA_DIR, "lens-assets", "adaptive-music");

function decodeStudioAudioDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const m = dataUrl.match(/^data:audio\/(wav|mpeg|mp3|ogg|flac);base64,(.+)$/);
  if (!m) return null;
  const sub = m[1] === "mp3" ? "mpeg" : m[1];
  const mimeType = `audio/${sub}`;
  const ext = m[1] === "mpeg" ? "mp3" : m[1] === "mp3" ? "mp3" : m[1];
  try {
    const buf = Buffer.from(m[2], "base64");
    if (!buf.length || buf.length > STUDIO_AUDIO_MAX_BYTES) return null;
    return { buf, mimeType, ext };
  } catch {
    return null;
  }
}

function ensureRouteArtifactsTableStudio(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS route_artifacts (
      artifact_id  TEXT PRIMARY KEY,
      dtu_id       TEXT,
      name         TEXT NOT NULL,
      mime_type    TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes   INTEGER NOT NULL DEFAULT 0,
      storage_mode TEXT NOT NULL DEFAULT 'inline',
      content_b64  TEXT,
      storage_path TEXT,
      created_by   TEXT NOT NULL,
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      description  TEXT NOT NULL DEFAULT '',
      tags         TEXT NOT NULL DEFAULT '[]',
      visibility   TEXT NOT NULL DEFAULT 'private'
    );
    CREATE INDEX IF NOT EXISTS idx_route_artifacts_dtu ON route_artifacts (dtu_id);
    CREATE INDEX IF NOT EXISTS idx_route_artifacts_creator ON route_artifacts (created_by, created_at DESC);
  `);

  // Idempotently add the visibility column. Existing rows become private,
  // preserving the previous private-by-absence behaviour for render artifacts.
  try {
    const hasVisibility = db
      .prepare("PRAGMA table_info(route_artifacts)")
      .all()
      .some((col) => col.name === "visibility");
    if (!hasVisibility) {
      db.exec(`ALTER TABLE route_artifacts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'`);
    }
  } catch (err) {
    console.error("[studio] visibility column bootstrap failed:", err.message);
  }
}

// Persist a client-rendered audio buffer (decoded from a data: URL) into
// route_artifacts so /api/artifacts/:id/download serves the REAL bytes. Inline
// base64 ≤1 MB, else written to disk. Returns the artifact descriptor; throws on
// write/DB failure (caller catches and reports an honest failure). This is the
// shared producer for `bounce` + `export-stems` — neither fabricates a URL.
async function persistStudioRenderArtifact(db, { decoded, userId, fileName, description, tags }) {
  ensureRouteArtifactsTableStudio(db);
  const artifactId = crypto.randomUUID();
  const dtuId = `dtu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const inline = decoded.buf.length <= 1024 * 1024;
  const contentB64 = inline ? decoded.buf.toString("base64") : null;
  let storagePath = null;
  if (!inline) {
    const dir = path.join(STUDIO_DATA_DIR, "lens-assets", "studio-renders", userId);
    await fsp.mkdir(dir, { recursive: true });
    storagePath = path.join(dir, fileName);
    await fsp.writeFile(storagePath, decoded.buf);
  }
  db.prepare(`
    INSERT INTO route_artifacts (
      artifact_id, dtu_id, name, mime_type, size_bytes,
      storage_mode, content_b64, storage_path, created_by, description, tags
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    artifactId, dtuId, fileName, decoded.mimeType, decoded.buf.length,
    inline ? "inline" : "disk", contentB64, storagePath, userId,
    description || "Studio render", JSON.stringify(tags || []),
  );
  return { artifactId, sizeBytes: decoded.buf.length, mimeType: decoded.mimeType, downloadUrl: `/api/artifacts/${artifactId}/download` };
}

export default function registerStudioActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("studio", "projectTimeline", (ctx, artifact, _params) => {
    const tasks = artifact.data?.tasks || [];
    if (tasks.length === 0) return { ok: true, result: { message: "Add tasks with start/end dates and dependencies to build a timeline." } };
    const processed = tasks.map((t, i) => {
      const start = new Date(t.start || t.startDate || Date.now());
      const end = new Date(t.end || t.endDate || start.getTime() + 7 * 86400000);
      const duration = Math.ceil((end.getTime() - start.getTime()) / 86400000);
      return { id: t.id || `task-${i}`, name: t.name || t.title || `Task ${i + 1}`, start: start.toISOString().split("T")[0], end: end.toISOString().split("T")[0], duration, dependencies: t.dependencies || t.deps || [], status: t.status || "pending" };
    });
    // Critical path: longest chain through dependencies
    const taskMap = Object.fromEntries(processed.map(t => [t.id, t]));
    const getChainLength = (taskId, visited = new Set()) => {
      if (visited.has(taskId)) return 0;
      visited.add(taskId);
      const task = taskMap[taskId];
      if (!task) return 0;
      const depLengths = (task.dependencies || []).map(d => getChainLength(d, new Set(visited)));
      return task.duration + Math.max(0, ...depLengths);
    };
    const criticalPaths = processed.map(t => ({ id: t.id, totalDuration: getChainLength(t.id) })).sort((a, b) => b.totalDuration - a.totalDuration);
    const projectStart = new Date(Math.min(...processed.map(t => new Date(t.start).getTime())));
    const projectEnd = new Date(Math.max(...processed.map(t => new Date(t.end).getTime())));
    const totalDays = Math.ceil((projectEnd.getTime() - projectStart.getTime()) / 86400000);
    const completed = processed.filter(t => t.status === "completed" || t.status === "done").length;
    return { ok: true, result: { totalTasks: processed.length, completed, inProgress: processed.filter(t => t.status === "in-progress" || t.status === "active").length, pending: processed.filter(t => t.status === "pending").length, projectStart: projectStart.toISOString().split("T")[0], projectEnd: projectEnd.toISOString().split("T")[0], totalDays, completionRate: Math.round((completed / processed.length) * 100), criticalPath: criticalPaths[0], tasks: processed } };
  });

  registerLensAction("studio", "assetTracker", (ctx, artifact, _params) => {
    const assets = artifact.data?.assets || [];
    if (assets.length === 0) return { ok: true, result: { message: "Add digital assets to track." } };
    const byType = {};
    let totalSize = 0;
    const orphaned = [];
    assets.forEach(a => {
      const type = a.type || a.format || (a.name || "").split(".").pop() || "unknown";
      if (!byType[type]) byType[type] = { count: 0, totalSize: 0 };
      byType[type].count++;
      const size = parseFloat(a.size || a.fileSize) || 0;
      byType[type].totalSize += size;
      totalSize += size;
      if (a.references === 0 || a.orphaned) orphaned.push({ name: a.name, type, size });
    });
    const typeBreakdown = Object.entries(byType).map(([type, data]) => ({
      type, count: data.count, totalSizeMB: Math.round(data.totalSize / 1024 / 1024 * 100) / 100 || Math.round(data.totalSize * 100) / 100, percentage: Math.round((data.count / assets.length) * 100),
    })).sort((a, b) => b.count - a.count);
    return { ok: true, result: { totalAssets: assets.length, totalSizeMB: Math.round(totalSize / 1024 / 1024 * 100) / 100 || Math.round(totalSize * 100) / 100, typeBreakdown, orphanedAssets: orphaned.length, orphaned: orphaned.slice(0, 20), duplicateCandidates: assets.filter((a, i) => assets.findIndex(b => b.name === a.name) !== i).map(a => a.name) } };
  });

  registerLensAction("studio", "renderEstimate", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const width = parseInt(data.width || data.resolutionX) || 1920;
    const height = parseInt(data.height || data.resolutionY) || 1080;
    const frames = parseInt(data.frames || data.frameCount) || 1;
    const complexity = parseFloat(data.complexity) || 1.0;
    const fps = parseInt(data.fps) || 24;
    const samples = parseInt(data.samples || data.sampleCount) || 128;
    const pixelCount = width * height;
    const baseTimePerFrame = (pixelCount / 1000000) * (samples / 128) * complexity * 2;
    const totalSeconds = baseTimePerFrame * frames;
    const totalMinutes = Math.round(totalSeconds / 60);
    const totalHours = Math.round(totalSeconds / 3600 * 10) / 10;
    const duration = frames / fps;
    return { ok: true, result: { resolution: `${width}x${height}`, frames, fps, duration: `${Math.round(duration * 100) / 100}s`, samples, complexity, estimatedPerFrame: `${Math.round(baseTimePerFrame * 10) / 10}s`, estimatedTotal: totalMinutes < 60 ? `${totalMinutes} min` : `${totalHours} hours`, estimatedTotalSeconds: Math.round(totalSeconds), recommendations: [ width > 3840 ? "Consider rendering at lower resolution first for previews" : null, samples > 256 ? "High sample count — consider progressive rendering" : null, frames > 1000 ? "Long render — consider distributed rendering" : null, complexity > 2 ? "High complexity — optimize geometry and materials" : null ].filter(Boolean) } };
  });

  registerLensAction("studio", "versionCompare", (ctx, artifact, _params) => {
    const v1 = artifact.data?.v1 || artifact.data?.version1 || {};
    const v2 = artifact.data?.v2 || artifact.data?.version2 || {};
    if (Object.keys(v1).length === 0 || Object.keys(v2).length === 0) return { ok: true, result: { message: "Provide v1 and v2 project versions to compare." } };
    const v1Assets = v1.assets || [];
    const v2Assets = v2.assets || [];
    const v1Names = new Set(v1Assets.map(a => a.name || a.id));
    const v2Names = new Set(v2Assets.map(a => a.name || a.id));
    const added = v2Assets.filter(a => !v1Names.has(a.name || a.id));
    const removed = v1Assets.filter(a => !v2Names.has(a.name || a.id));
    const modified = v2Assets.filter(a => {
      const original = v1Assets.find(o => (o.name || o.id) === (a.name || a.id));
      return original && (original.size !== a.size || original.hash !== a.hash || original.modified !== a.modified);
    });
    const v1Size = v1Assets.reduce((s, a) => s + (parseFloat(a.size) || 0), 0);
    const v2Size = v2Assets.reduce((s, a) => s + (parseFloat(a.size) || 0), 0);
    return { ok: true, result: { v1: { name: v1.name || "v1", assetCount: v1Assets.length, totalSize: v1Size }, v2: { name: v2.name || "v2", assetCount: v2Assets.length, totalSize: v2Size }, diff: { added: added.length, removed: removed.length, modified: modified.length, unchanged: v2Assets.length - added.length - modified.length, sizeDelta: v2Size - v1Size }, addedAssets: added.map(a => a.name || a.id).slice(0, 20), removedAssets: removed.map(a => a.name || a.id).slice(0, 20), modifiedAssets: modified.map(a => a.name || a.id).slice(0, 20) } };
  });

  // ─── 2026 parity — Ableton/FL/Logic/Bitwig project state substrate ──
  //
  // Web Audio engine itself lives in the frontend; backend persists projects,
  // tracks, clips, transport, and effects-chain config. Per-user.

  function getStudioState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.studioLens) {
      STATE.studioLens = {
        projects: new Map(), // userId -> Map<id, project>
      };
    }
    return STATE.studioLens;
  }
  function saveStudioState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  /**
   * Save one project without rewriting the whole server state. Autosaves come
   * every few seconds, and each whole-state save serializes ~28 MB; when one
   * lands mid-save the server re-serializes atomically and stalls, which is
   * what shed studio requests with "Server busy". The per-project store
   * (lib/studio-project-store.js) writes just this project; the snapshot
   * still carries studioLens and refreshes on the next save of anything else.
   * When the store is off, not the save owner, or a write fails, this falls
   * back to the whole-state save, so a project is never left unsaved.
   */
  function persistStudioProject(ownerUserId, project) {
    const store = globalThis._concordStudioProjectStore;
    if (store && typeof store.persist === "function") {
      try {
        if (store.persist(ownerUserId, project, { onFail: saveStudioState })) return;
      } catch (_e) { /* fall through to the whole-state save */ }
    }
    saveStudioState();
  }
  function studioActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function nextStudioId(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function nowIsoStudio() { return new Date().toISOString(); }

  // ── Projects CRUD ──
  //
  // studioLens.projects is the durable roster (LENS_STATE_KEYS + saveStudioState).
  // The DAW UI used to POST only a generic lens artifact (`/api/lens/studio`)
  // while Arrange / dashboard-summary / Keep read this Map — create looked
  // successful and then vanished from every read path that mattered (INC-SWEEP
  // studio F1). Create/save/list/get all go through this store; `daw` holds the
  // JSON-safe DAWProject snapshot the browser reopens after reload.

  function normalizeStudioTimeSig(raw) {
    if (Array.isArray(raw) && raw.length >= 2) {
      const num = Math.max(1, Math.min(16, Number(raw[0]) || 4));
      const den = [1, 2, 4, 8, 16].includes(Number(raw[1])) ? Number(raw[1]) : 4;
      return `${num}/${den}`;
    }
    const s = String(raw || "4/4").trim();
    return /^\d{1,2}\/\d{1,2}$/.test(s) ? s : "4/4";
  }

  /** Strip non-JSON DAW fields (AudioBuffer, etc.) so the snapshot round-trips. */
  function sanitizeDawSnapshot(daw) {
    if (!daw || typeof daw !== "object") return null;
    try {
      const clone = JSON.parse(JSON.stringify(daw, (_k, v) => {
        if (typeof v === "function") return undefined;
        if (typeof globalThis.AudioBuffer !== "undefined" && v instanceof globalThis.AudioBuffer) return undefined;
        return v;
      }));
      if (clone && typeof clone === "object") clone.audioBuffers = {};
      return clone;
    } catch {
      return null;
    }
  }

  // ── Versions (snapshots) ──
  // Each project keeps up to STUDIO_MAX_VERSIONS snapshots of its DAW state:
  // automatic ones (at most every STUDIO_AUTO_VERSION_MS while saving), one
  // whenever a save from another device overwrites newer work (rev conflict),
  // manual ones, and one before every restore. Restore never loses data.
  const STUDIO_MAX_VERSIONS = 20;
  const STUDIO_AUTO_VERSION_MS = 10 * 60 * 1000;
  function pushStudioVersion(project, label) {
    if (!project.daw) return null;
    if (!Array.isArray(project.versions)) project.versions = [];
    const v = {
      id: nextStudioId("ver"),
      at: nowIsoStudio(),
      label: String(label || "Auto-save").slice(0, 80),
      rev: Number(project.rev) || 0,
      daw: project.daw,
    };
    project.versions.push(v);
    if (project.versions.length > STUDIO_MAX_VERSIONS) project.versions.splice(0, project.versions.length - STUDIO_MAX_VERSIONS);
    return v;
  }
  function studioVersionMeta(v) { return { id: v.id, at: v.at, label: v.label, rev: v.rev }; }
  /** Public shape of a project: never ship the version blobs. */
  function publicStudioProject(project, { includeDaw = true } = {}) {
    const { versions, daw, adding: _adding, ...meta } = project;
    return { ...meta, rev: Number(project.rev) || 0, versionCount: Array.isArray(versions) ? versions.length : 0, ...(includeDaw ? { daw } : {}) };
  }

  registerLensAction("studio", "project-list", (ctx, _artifact, _params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const map = s.projects.get(userId);
    if (!map) return { ok: true, result: { projects: [] } };
    const projects = Array.from(map.values())
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map(({ tracks, daw, versions, adding: _adding, ...meta }) => ({
        ...meta,
        rev: Number(meta.rev) || 0,
        trackCount: Array.isArray(daw?.tracks) ? daw.tracks.length : Array.isArray(tracks) ? tracks.length : 0,
        hasDaw: !!daw,
        versionCount: Array.isArray(versions) ? versions.length : 0,
      }));
    return { ok: true, result: { projects } };
  });

  let studioProjectCreateHandler = null;
  registerLensAction("studio", "project-create", studioProjectCreateHandler = (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const name = String(params.name || params.title || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (name.length > 80) return { ok: false, error: "name too long" };
    const bpmMissing = params.bpm === undefined || params.bpm === null || params.bpm === "";
    const bpmRaw = bpmMissing ? 120 : Number(params.bpm);
    if (!Number.isFinite(bpmRaw) || bpmRaw < 30 || bpmRaw > 300) {
      return { ok: false, error: "bpm 30-300", field: "bpm", message: "Tempo must be a number from 30 to 300." };
    }
    const bpm = bpmRaw;
    const daw = sanitizeDawSnapshot(params.daw);
    const now = nowIsoStudio();
    const project = {
      id: nextStudioId("proj"),
      name,
      bpm,
      key: String(params.key || "C").trim().slice(0, 8) || "C",
      scale: String(params.scale || "major").trim().slice(0, 16) || "major",
      genre: params.genre != null && String(params.genre).trim()
        ? String(params.genre).trim().slice(0, 40)
        : null,
      timeSignature: normalizeStudioTimeSig(params.timeSignature),
      masterVolume: 0.8,
      tracks: [],
      daw,
      rev: 1,
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    if (!s.projects.has(userId)) s.projects.set(userId, new Map());
    s.projects.get(userId).set(project.id, project);
    persistStudioProject(userId, project);
    return { ok: true, result: { project: publicStudioProject(project) } };
  });

  // ── AI Composition (deterministic, no LLM) ──
  //
  // Builds a complete song from a prompt/seed and persists it as a Studio
  // project. Every note is deterministic: same input+seed → identical
  // project+song. The returned `song` is also rendered client-side into a
  // playable WAV by components/chat/SongArtifactPlayer.tsx.

  const COMPOSE_GENRE_DEFAULTS = {
    lofi:    { bpm: 85,  key: "C",  scale: "major" },
    pop:     { bpm: 120, key: "C",  scale: "major" },
    rock:    { bpm: 130, key: "E",  scale: "minor" },
    edm:     { bpm: 128, key: "C",  scale: "minor" },
    hiphop:  { bpm: 95,  key: "F#", scale: "minor" },
    jazz:    { bpm: 110, key: "Bb", scale: "major" },
    ambient: { bpm: 70,  key: "D",  scale: "major" },
  };

  const COMPOSE_PROGRESSIONS = {
    lofi:    ["I",  "V",  "vi", "IV"],
    pop:     ["I",  "V",  "vi", "IV"],
    rock:    ["i",  "VII", "VI", "v"],
    edm:     ["i",  "VI", "III", "VII"],
    hiphop:  ["i",  "VII"],
    jazz:    ["ii", "V",  "I",  "IV"],
    ambient: ["I",  "IV"],
  };

  const COMPOSE_DRUMS = {
    lofi:    { kick: [0, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
    pop:     { kick: [0, 8],      snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
    rock:    { kick: [0, 6, 10],  snare: [4, 12], hat: [2, 6, 10, 14] },
    edm:     { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
    hiphop:  { kick: [0, 10],    snare: [4, 12], hat: [2, 6, 10, 14] },
    jazz:    { kick: [0, 8],      snare: [4, 12], hat: [1, 3, 5, 7, 9, 11, 13, 15] },
    ambient: { kick: [0],         snare: [],       hat: [4, 12] },
  };

  const KEY_SEMITONES = {
    C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5,
    "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
  };

  function mulberry32(a) {
    return function() {
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seedFromString(s) {
    let h = 1779033703 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) || 1;
    };
  }

  function scaleSemitones(scale) {
    return scale === "minor" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  }

  function degreeToSemitoneIndex(degree, scale) {
    const major = { I: 0, ii: 1, iii: 2, IV: 3, V: 4, vi: 5, "vii°": 6 };
    const minor = { i: 0, "ii°": 1, III: 2, iv: 3, v: 4, VI: 5, VII: 6 };
    const table = scale === "minor" ? minor : major;
    return table[degree];
  }

  function midiForDegree(rootSemi, scale, degree, octave) {
    const idx = degreeToSemitoneIndex(degree, scale);
    if (idx == null) return null;
    const intervals = scaleSemitones(scale);
    const semi = (rootSemi + intervals[idx]) % 12;
    return (octave + 1) * 12 + semi;
  }

  function chordOffsets(degree) {
    const s = String(degree);
    if (s.includes("°")) return [0, 3, 6];
    if (s === s.toLowerCase()) return [0, 3, 7]; // minor
    return [0, 4, 7]; // major
  }

  function makeSynthPreset(id, name, category, shape, filterFreq, ampEnv, filterEnv) {
    return {
      id, name, type: "subtractive", category, tags: [category],
      oscillators: [{ shape, detune: 0, octave: 0, level: 1, phase: 0 }],
      filter: { type: "lowpass", frequency: filterFreq, resonance: 1, envelope: 0.3, keyTrack: 0.3 },
      ampEnvelope: ampEnv,
      filterEnvelope: filterEnv || { attack: 0.01, decay: 0.2, sustain: 0.3, release: 0.2 },
      lfo: [], effects: [], polyphony: 8, portamento: 0, unison: 1, unisonDetune: 0,
    };
  }

  // Generation audit item (1): element-level compose inputs. These helpers
  // validate + clamp, falling back to the genre default on bad input, so a
  // bad element-level value never fails the compose — it just doesn't steer.
  function cleanComposeSteps(value) {
    if (!Array.isArray(value)) return null;
    const steps = [...new Set(value.filter((s) => Number.isInteger(s) && s >= 0 && s < 16))].sort((a, b) => a - b);
    return steps.slice(0, 16);
  }
  function clampComposeNum(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }
  function normalizeComposeMixer(mixer) {
    const m = mixer && typeof mixer === "object" && !Array.isArray(mixer) ? mixer : {};
    const eq = m.eq && typeof m.eq === "object" ? m.eq : {};
    const comp = m.compressor && typeof m.compressor === "object" ? m.compressor : {};
    const levels = m.levels && typeof m.levels === "object" ? m.levels : {};
    const sat = m.saturation;
    const satObj = sat && typeof sat === "object" ? sat : {};
    const drive = clampComposeNum(sat != null && typeof sat !== "object" ? sat : satObj.drive, 0, 1, 0);
    return {
      eq: {
        lowGain: clampComposeNum(eq.lowGain, -24, 24, 0),
        midGain: clampComposeNum(eq.midGain, -24, 24, 0),
        highGain: clampComposeNum(eq.highGain, -24, 24, 0),
      },
      saturation: { drive, mix: clampComposeNum(satObj.mix, 0, 1, 1) },
      compressor: {
        threshold: clampComposeNum(comp.threshold, -60, 0, -12),
        ratio: clampComposeNum(comp.ratio, 1, 20, 2),
        attack: clampComposeNum(comp.attack, 0, 1, 0.01),
        release: clampComposeNum(comp.release, 0, 1, 0.1),
      },
      levels: {
        master: clampComposeNum(levels.master, -60, 6, 0),
        chords: clampComposeNum(levels.chords, -60, 6, 0),
        bass: clampComposeNum(levels.bass, -60, 6, 0),
        melody: clampComposeNum(levels.melody, -60, 6, 0),
      },
    };
  }

  function composeSong(params) {
    const genre = COMPOSE_GENRE_DEFAULTS[params.genre] ? params.genre : "lofi";
    const defaults = COMPOSE_GENRE_DEFAULTS[genre];
    const prompt = String(params.prompt || "").trim().slice(0, 200) || null;
    const title = String(params.title || prompt || "").trim() || `Untitled ${genre.charAt(0).toUpperCase() + genre.slice(1)}`;
    const key = String(params.key || defaults.key).trim();
    const scale = String(params.scale || defaults.scale).trim().toLowerCase();
    let bpm = Number(params.bpm) || defaults.bpm;
    bpm = Math.max(60, Math.min(180, bpm));
    let bars = Number(params.bars) || 8;
    bars = Math.max(4, Math.min(16, bars));
    const seedSrc = params.seed != null ? Number(params.seed) : seedFromString(`${title}\0${genre}`)();
    const rng = mulberry32(seedSrc || 1);
    let noteCounter = 0;
    const makeNoteId = () => `note_${(seedSrc || 1).toString(36)}_${(noteCounter++).toString(36)}`;
    const rootSemi = KEY_SEMITONES[key] ?? 0;
    // A style's chords are written for one mode; asked for in the other, they
    // named chords that mode doesn't have, so the chords and bass came out empty.
    const written = COMPOSE_PROGRESSIONS[genre] || COMPOSE_PROGRESSIONS.lofi;
    const progression = written.every((d) => degreeToSemitoneIndex(d, scale) != null) ? written : scale === "minor" ? ["i", "VI", "III", "VII"] : ["I", "V", "vi", "IV"];
    const scaleIntervals = scaleSemitones(scale);

    // Element-level inputs (generation audit item 1). A kit names a drum
    // pattern from the COMPOSE_DRUMS table, independent of the song genre;
    // there is no separate sample library in compose, so the kit IS the
    // drum-pattern set. Explicit step arrays override the kit per lane.
    const kit = COMPOSE_DRUMS[params.kit] ? params.kit : genre;
    const kitPattern = COMPOSE_DRUMS[kit] || COMPOSE_DRUMS.lofi;
    const drumOverride = params.drums && typeof params.drums === "object" && !Array.isArray(params.drums) ? params.drums : {};
    // The only synth presets compose knows; a role keeps its default preset
    // when the caller names one that does not exist.
    const PRESET_IDS = ["pad-warm", "sub-bass", "saw-lead"];
    const rolePreset = { chords: "pad-warm", bass: "sub-bass", melody: "saw-lead" };
    const presetsIn = params.presets && typeof params.presets === "object" && !Array.isArray(params.presets) ? params.presets : {};
    const presets = {};
    for (const role of Object.keys(rolePreset)) {
      presets[role] = PRESET_IDS.includes(presetsIn[role]) ? presetsIn[role] : rolePreset[role];
    }
    // Melody octave/range: the range is octave bounds (inclusive). A single
    // octave reproduces the old fixed-octave-5 behaviour exactly, including
    // the seeded RNG sequence (no extra draw when the range spans one octave).
    const melodyOctave = Math.floor(clampComposeNum(params.melodyOctave, 2, 7, 5));
    const rangeIn = Array.isArray(params.melodyRange) ? params.melodyRange : null;
    let melodyRange = [melodyOctave, melodyOctave];
    if (rangeIn && rangeIn.length === 2) {
      const lo = Math.floor(clampComposeNum(rangeIn[0], 2, 7, melodyOctave));
      const hi = Math.floor(clampComposeNum(rangeIn[1], 2, 7, melodyOctave));
      melodyRange = [Math.min(lo, hi), Math.max(lo, hi)];
    }
    const mixer = normalizeComposeMixer(params.mixer);

    const beatsPerBar = 4;
    const totalBeats = bars * beatsPerBar;

    // Chord pad track
    const chordNotes = [];
    for (let bar = 0; bar < bars; bar++) {
      const degree = progression[bar % progression.length];
      const root = midiForDegree(rootSemi, scale, degree, 4);
      if (root == null) continue;
      const offsets = chordOffsets(degree);
      for (const offset of offsets) {
        chordNotes.push({
          id: makeNoteId(),
          pitch: root + offset,
          velocity: 70,
          startBeat: bar * beatsPerBar,
          lengthBeats: beatsPerBar,
          channel: 1,
        });
      }
    }

    // Bass track (root movement + genre rhythm)
    const bassNotes = [];
    const bassRhythm = genre === "lofi" ? [0, 2] :
      genre === "pop" ? [0, 1, 2, 3] :
      genre === "rock" ? [0, 1.5, 2.5, 3] :
      genre === "edm" ? [0, 1, 2, 3] :
      genre === "hiphop" ? [0, 2.5] :
      genre === "jazz" ? [0, 1, 2, 3] :
      [0];
    for (let bar = 0; bar < bars; bar++) {
      const degree = progression[bar % progression.length];
      const root = midiForDegree(rootSemi, scale, degree, 2);
      if (root == null) continue;
      for (const offset of bassRhythm) {
        bassNotes.push({
          id: makeNoteId(),
          pitch: root,
          velocity: 100,
          startBeat: bar * beatsPerBar + offset,
          lengthBeats: 0.5,
          channel: 2,
        });
      }
    }

    // Melody track (scale-constrained, rests allowed, resolves to tonic)
    const melodyNotes = [];
    const tonicSemi = (rootSemi + scaleIntervals[0]) % 12;
    const tonicPitch = melodyRange[0] * 12 + tonicSemi;
    for (let beat = 0; beat < totalBeats;) {
      const bar = Math.floor(beat / beatsPerBar);
      const isLastBar = bar === bars - 1;
      const isLastBeat = beat >= totalBeats - 1;
      const rest = rng() < 0.3 && !isLastBeat;
      const degree = progression[bar % progression.length];
      const chordRootIdx = degreeToSemitoneIndex(degree, scale);
      if (rest) {
        beat += 0.5;
        continue;
      }
      let noteIdx;
      if (isLastBeat) {
        noteIdx = 0; // resolve to tonic
      } else if (chordRootIdx != null && rng() < 0.5) {
        noteIdx = chordRootIdx;
      } else {
        noteIdx = Math.floor(rng() * scaleIntervals.length);
      }
      const semi = scaleIntervals[noteIdx];
      // One octave by default (no extra RNG draw, so the old seeded output
      // is unchanged); a wider range picks the note octave from the seed.
      const noteOctave = melodyRange[1] === melodyRange[0]
        ? melodyRange[0]
        : melodyRange[0] + Math.floor(rng() * (melodyRange[1] - melodyRange[0] + 1));
      const pitch = (noteOctave + 1) * 12 + ((rootSemi + semi) % 12);
      const length = rng() < 0.6 ? 1 : 0.5;
      melodyNotes.push({
        id: makeNoteId(),
        pitch: isLastBeat ? tonicPitch : Math.max(0, Math.min(127, pitch)),
        velocity: 80 + Math.floor(rng() * 40),
        startBeat: beat,
        lengthBeats: Math.min(length, totalBeats - beat),
        channel: 3,
      });
      beat += length;
    }

    // Drum pattern: explicit step arrays win per lane, then the named kit,
    // then the song genre's pattern.
    const lanes = ["kick", "snare", "hat"].map((pad) => ({
      pad,
      hits: cleanComposeSteps(drumOverride[pad]) ?? (kitPattern[pad] || []),
    }));

    const durationSec = (bars * beatsPerBar * 60) / bpm;

    const tracks = [
      { name: "Chords", role: "chords", preset: presets.chords, notes: chordNotes },
      { name: "Bass",   role: "bass",   preset: presets.bass, notes: bassNotes },
      { name: "Melody", role: "melody", preset: presets.melody, notes: melodyNotes },
    ];

    return {
      title, genre, bpm, key, scale, bars, durationSec,
      tracks,
      drums: { steps: 16, stepBeats: 0.25, lanes },
      kit, melodyOctave, melodyRange, presets, prompt, mixer,
    };
  }

  const DRUM_NOTES = { kick: 36, snare: 38, hat: 42 };
  const SONG_PARTS = ["chords", "bass", "melody", "drums"];

  /**
   * A song in sections. Each section is its own composeSong, so sections that
   * share a seed share their tune, and a section can leave parts out.
   * `sounds` names Studio library sounds per part; drums need a kit to be heard.
   */
  function composeSections(params) {
    const list = Array.isArray(params.sections) ? params.sections.slice(0, 12) : [];
    if (!list.length) return { error: "sections is a list of 1 to 12 parts of the song." };
    const sounds = {};
    for (const part of SONG_PARTS) {
      const id = params.sounds?.[part];
      if (id === undefined) continue;
      const sound = findSound(id);
      if (sound?.kind !== (part === "drums" ? "kit" : "instrument")) return { error: `sounds.${part} is not in the library. Use sounds-browse and pass one of its ids.` };
      sounds[part] = id;
    }
    let song = null, at = 0;
    const drumNotes = [], sections = [];
    for (const [i, sec] of list.entries()) {
      const one = composeSong({ ...params, bars: sec?.bars, seed: sec?.seed ?? params.seed });
      const plays = Array.isArray(sec?.parts) ? SONG_PARTS.filter((p) => sec.parts.includes(p)) : SONG_PARTS;
      const beats = one.bars * 4;
      const move = (t) => (plays.includes(t.role) ? t.notes.map((n) => ({ ...n, id: `s${i}_${n.id}`, startBeat: n.startBeat + at })) : []);
      if (!song) song = { ...one, bars: 0, tracks: one.tracks.map((t) => ({ ...t, preset: sounds[t.role] || t.preset, notes: [] })) };
      one.tracks.forEach((t, k) => song.tracks[k].notes.push(...move(t)));
      if (plays.includes("drums")) {
        for (let bar = 0; bar < one.bars; bar++) {for (const lane of one.drums.lanes) {for (const step of lane.hits) {
          drumNotes.push({ id: `s${i}_d${drumNotes.length}`, pitch: DRUM_NOTES[lane.pad], velocity: lane.pad === "hat" ? (step % 4 ? 62 : 80) : step % 8 ? 96 : 108, startBeat: at + bar * 4 + step * 0.25, lengthBeats: 0.25, channel: 10 });
        }}}
      }
      sections.push({ name: String(sec?.name || `Part ${i + 1}`).slice(0, 40), startBar: at / 4, bars: one.bars, parts: plays });
      at += beats; song.bars += one.bars;
    }
    if (sounds.drums && drumNotes.length) song.tracks.push({ name: "Drums", role: "drums", preset: sounds.drums, notes: drumNotes });
    return { song: { ...song, durationSec: (song.bars * 4 * 60) / song.bpm, sections, sounds } };
  }

  function buildDawSnapshot(song) {
    const now = Date.now();
    const trackColors = ["#7c3aed", "#10b981", "#f59e0b", "#ef4444"];
    const tracks = song.tracks.map((t, i) => {
      const trackId = nextStudioId("track");
      return {
        id: trackId,
        name: t.name,
        type: "midi",
        color: trackColors[i % trackColors.length],
        volume: song.mixer?.levels?.[t.role] ?? 0,
        pan: 0,
        mute: false,
        solo: false,
        armed: false,
        frozen: false,
        height: 56,
        instrumentId: t.preset,
        effectChain: [],
        sendLevels: {},
        clips: [{
          id: nextStudioId("clip"),
          name: `${t.name} Clip`,
          type: "midi",
          trackId,
          startBeat: 0,
          lengthBeats: song.bars * 4,
          offset: 0,
          color: trackColors[i % trackColors.length],
          looped: false,
          loopLength: song.bars * 4,
          fadeIn: 0,
          fadeOut: 0,
          gain: 0,
          pitch: 0,
          reversed: false,
          timeStretch: 1,
          midiNotes: t.notes,
        }],
        automationLanes: [],
        inputSource: null,
        outputTarget: "master",
      };
    });

    // The compose mixer (generation audit item 1) steers the master bus:
    // EQ + compressor params land on the existing inserts, saturation adds a
    // Master Saturation insert only when a drive is given, and levels set
    // the master + per-track volumes. Without a mixer the bus is unchanged.
    const mixer = song.mixer || null;
    const masterInserts = [
      { id: "master-eq", type: "eq3", name: "Master EQ", enabled: true, wet: 1, params: mixer ? { ...mixer.eq } : { lowGain: 0, midGain: 0, highGain: 0 } },
      { id: "master-comp", type: "compressor", name: "Master Comp", enabled: true, wet: 1, params: mixer ? { ...mixer.compressor } : { threshold: -12, ratio: 2, attack: 0.01, release: 0.1 } },
    ];
    if (mixer && mixer.saturation && mixer.saturation.drive > 0) {
      masterInserts.push({ id: "master-sat", type: "overdrive", name: "Master Saturation", enabled: true, wet: 1, params: { drive: mixer.saturation.drive, mix: mixer.saturation.mix } });
    }
    masterInserts.push({ id: "master-lim", type: "limiter", name: "Master Limiter", enabled: true, wet: 1, params: { ceiling: -1, release: 0.1 } });

    return {
      id: nextStudioId("proj"),
      title: song.title,
      bpm: song.bpm,
      key: song.key,
      scale: song.scale,
      timeSignature: [4, 4],
      genre: song.genre,
      tracks,
      masterBus: {
        volume: mixer ? mixer.levels.master : 0,
        inserts: masterInserts,
        metering: { peakL: -60, peakR: -60, rmsL: -60, rmsR: -60, lufs: -14 },
      },
      masteringChain: {
        eq: { id: "mc-eq", type: "eq3", name: "EQ", enabled: true, wet: 1, params: { lowGain: 0, midGain: 0, highGain: 0 } },
        multibandCompressor: { id: "mc-comp", type: "multibandCompressor", name: "MB Comp", enabled: true, wet: 1, params: { threshold: -18, ratio: 3, attack: 0.01, release: 0.15 } },
        stereoWidener: { id: "mc-stereo", type: "stereoWidener", name: "Stereo", enabled: true, wet: 1, params: { width: 1 } },
        limiter: { id: "mc-lim", type: "limiter", name: "Limiter", enabled: true, wet: 1, params: { ceiling: -1, release: 0.1 } },
        loudnessTarget: -14,
        enabled: true,
      },
      arrangement: { lengthBars: song.bars, sections: [], markers: [], tempo: [] },
      transport: {
        bpm: song.bpm,
        timeSignature: [4, 4],
        swing: 0,
        loopEnabled: false,
        loopStart: 0,
        loopEnd: song.bars * 4,
        metronome: false,
        preRoll: 0,
      },
      audioBuffers: {},
      synthPresets: {
        "pad-warm": makeSynthPreset("pad-warm", "Warm Pad", "pad", "sawtooth", 2000, { attack: 0.5, decay: 0.5, sustain: 0.8, release: 1.5 }, { attack: 0.8, decay: 0.5, sustain: 0.5, release: 1.0 }),
        "sub-bass": makeSynthPreset("sub-bass", "Sub Bass", "bass", "sine", 400, { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.2 }, { attack: 0.01, decay: 0.2, sustain: 0.3, release: 0.2 }),
        "saw-lead": makeSynthPreset("saw-lead", "Saw Lead", "lead", "sawtooth", 3000, { attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.3 }, { attack: 0.05, decay: 0.3, sustain: 0.4, release: 0.3 }),
      },
      drumPatterns: {},
      createdAt: now,
      updatedAt: now,
      sessionDTUIds: [],
    };
  }

  // Asking for exact steps, sections or synths keeps the older step-by-step writer.
  const BY_HAND = ["sections", "sounds", "drums", "kit", "presets", "melodyOctave", "melodyRange", "mixer"];
  const LAST_SONG_MS = 2 * 60 * 60 * 1000;
  /** The song this person last had written, if it is recent enough for "make it darker" to mean it. */
  function lastWritten(s, ctx) {
    const mine = [...(s.projects.get(studioActor(ctx))?.values() || [])].filter((p) => p.daw?.compose?.brief && Date.now() - Date.parse(p.createdAt) < LAST_SONG_MS);
    return mine.at(-1) || null;
  }

  registerLensAction("studio", "compose", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const request = String(params.request || "").trim().slice(0, 1500);
    // With the person's own words to go on, a model's extra settings don't switch the writer.
    const byHand = params.sections !== undefined || (!request && BY_HAND.some((k) => params[k] !== undefined));
    const rawGenre = String(params.genre || "").toLowerCase().trim();
    const genre = COMPOSE_GENRE_DEFAULTS[rawGenre] ? rawGenre : "lofi";
    const defaults = COMPOSE_GENRE_DEFAULTS[genre];
    const title = String(params.title || "").trim();
    // Accept "C", "c#", "Eb", "E minor", "Am", "F# major" — brains rarely send
    // the bare canonical form. A mode suffix overrides the scale param.
    const rawKey = String(params.key || defaults.key).trim().replace(/♯/g, "#").replace(/♭/g, "b");
    const km = rawKey.match(/^([A-Ga-g])([#b]?)\s*(m|min|minor|maj|major)?$/);
    if (!km) return { ok: false, error: "key not recognized (use e.g. C, F#, Eb, Am)" };
    const key = km[1].toUpperCase() + (km[2] || "");
    const modeFromKey = km[3] ? (/^maj/i.test(km[3]) ? "major" : "minor") : null;
    const scale = (modeFromKey || String(params.scale || defaults.scale)).trim().toLowerCase();
    if (!(key in KEY_SEMITONES)) return { ok: false, error: "key not recognized (use e.g. C, F#, Eb, Am)" };
    if (scale !== "major" && scale !== "minor") return { ok: false, error: "scale must be major or minor" };
    let bpm = Number(params.bpm) || defaults.bpm;
    bpm = Math.max(60, Math.min(180, bpm));
    let bars = Number(params.bars) || 8;
    bars = Math.max(4, Math.min(16, bars));

    const keep = (song, daw) => {
      // Written but not kept: the caller can listen first, then use project-create.
      if (params.save === false) return { ok: true, result: { song, daw } };
      const created = studioProjectCreateHandler(ctx, null, {
        name: song.title,
        title: song.title,
        bpm: song.bpm,
        key: song.key,
        scale: song.scale,
        genre: song.genre,
        timeSignature: [4, 4],
        daw,
      });
      if (!created.ok) return created;
      const project = created.result.project;
      return { ok: true, result: { project: { id: project.id, name: project.name, bpm: project.bpm, key: project.key }, song } };
    };

    if (!byHand) {
      const last = request && isSongChange(request) ? lastWritten(s, ctx) : null;
      const was = last?.daw.compose;
      const brief = was
        ? changeBrief(was.brief, { ...params, request, genre: undefined, mood: undefined, instruments: undefined, melody: undefined, key: undefined, bpm: undefined, bars: undefined, prompt: undefined })
        : readSongBrief({ ...params, request, ...(params.key ? { key: modeFromKey ? `${key} ${modeFromKey}` : key } : {}) });
      // Asked in someone's own words, the same words twice should give two songs, not one.
      const seed = was ? was.seed : params.seed ?? (request ? crypto.randomInt(1, 2 ** 31) : undefined);
      const song = writeSong(brief, { title: was ? `${last.name.replace(/ \(take \d+\)$/, "")} (take ${(was.take || 1) + 1})`.slice(0, 80) : title || String(params.prompt || "").trim().slice(0, 80), seed, prompt: String(params.prompt || request || "").trim().slice(0, 200) || null });
      if (was) song.changedFrom = last.name;
      const daw = buildDawSnapshot(song);
      // What "make it darker" starts from next time.
      daw.compose = { seed: song.seed, take: was ? (was.take || 1) + 1 : 1, brief: { ...brief, notes: [], bpm: song.bpm, bars: song.bars, key: song.key, mode: song.scale, played: { ...was?.brief.played, ...song.sounds } } };
      return keep(song, daw);
    }

    const want = {
      genre, title, key, scale, bpm, bars, seed: params.seed,
      drums: params.drums, kit: params.kit, presets: params.presets,
      melodyOctave: params.melodyOctave, melodyRange: params.melodyRange,
      mixer: params.mixer, prompt: params.prompt,
    };
    const inParts = params.sections === undefined ? null : composeSections({ ...want, sections: params.sections, sounds: params.sounds });
    if (inParts?.error) return { ok: false, error: inParts.error };
    const song = inParts?.song || composeSong(want);
    return keep(song, buildDawSnapshot(song));
  });

  registerLensAction("studio", "project-save", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveStudioProject(s, ctx, id);
    if (!resolved.ok) return { ok: false, error: "not found" };
    const project = resolved.project;
    if (params.name != null || params.title != null) {
      const name = String(params.name || params.title || "").trim();
      if (!name) return { ok: false, error: "name required", message: "Song title is required." };
      if (name.length > 80) return { ok: false, error: "name too long", message: "Song title must be 80 characters or fewer." };
      project.name = name;
    }
    if (params.bpm != null) {
      const bpm = Number(params.bpm);
      if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) return { ok: false, error: "invalid_input", field: "bpm", message: "Tempo must be a number from 30 to 300." };
      project.bpm = bpm;
    }
    if (params.key != null) project.key = String(params.key).trim().slice(0, 8) || project.key;
    if (params.scale != null) project.scale = String(params.scale).trim().slice(0, 16) || project.scale;
    if (params.genre !== undefined) {
      project.genre = params.genre != null && String(params.genre).trim()
        ? String(params.genre).trim().slice(0, 40)
        : null;
    }
    if (params.timeSignature != null) project.timeSignature = normalizeStudioTimeSig(params.timeSignature);
    let conflict = false;
    if (params.daw !== undefined) {
      const daw = sanitizeDawSnapshot(params.daw);
      if (params.daw != null && !daw) return { ok: false, error: "daw snapshot not serializable" };
      const currentRev = Number(project.rev) || 0;
      const baseRev = params.baseRev != null ? Number(params.baseRev) : currentRev;
      // Another device saved since this client loaded: keep that work as a version.
      if (project.daw && Number.isFinite(baseRev) && baseRev < currentRev) {
        conflict = true;
        pushStudioVersion(project, "Saved from another device (kept before overwrite)");
      } else if (project.daw) {
        const last = Array.isArray(project.versions) && project.versions.length ? project.versions[project.versions.length - 1] : null;
        if (!last || Date.now() - new Date(last.at).getTime() > STUDIO_AUTO_VERSION_MS) pushStudioVersion(project, "Auto-save");
      }
      project.daw = daw;
      project.rev = currentRev + 1;
    }
    project.updatedAt = nowIsoStudio();
    persistStudioProject(resolved.ownerUserId, project);
    return { ok: true, result: { project: publicStudioProject(project, { includeDaw: false }), conflict } };
  });

  // ── Music-only library for the Studio browser ──
  // Returns the caller's OWN DTUs that are music (audio, MIDI, stems, loops,
  // samples, presets, music DTUs). Non-music DTUs (documents, code, chats,
  // images) never reach the Studio import picker. Public community loops and
  // stems keep coming from music.browse.
  const STUDIO_AUDIO_EXT = /\.(wav|wave|aif|aiff|flac|mp3|m4a|aac|ogg|oga|opus|webm|caf)$/i;
  const STUDIO_MIDI_EXT = /\.(mid|midi|smf)$/i;
  const STUDIO_MUSIC_KINDS = new Set(["music_dtu", "audio_dtu", "music", "audio", "stem", "loop", "sample", "preset", "synth_preset", "drum_kit", "midi", "beat", "song", "studio_project", "adaptive_stem", "music_loop"]);
  const STUDIO_MUSIC_WORDS = /\b(music|audio|song|beat|loop|stem|sample|drum|kit|preset|synth|vocal|melody|chord|midi|bass|instrument|mix|master|bpm)s?\b/i;
  function classifyStudioMusicItem(d) {
    if (!d || typeof d !== "object") return null;
    const title = String(d.title || d.name || "");
    const kind = String(d.machine?.kind || d.kind || d.type || d.body?.type || d.data?.type || "").toLowerCase();
    const mime = String(d.mimeType || d.meta?.mimeType || d.artifact?.mimeType || d.artifact?.type || d.data?.mimeType || "").toLowerCase();
    const fileName = String(d.artifact?.name || d.artifact?.filename || d.meta?.fileName || d.data?.fileName || title);
    const tags = (Array.isArray(d.tags) ? d.tags : []).map((t) => String(t).toLowerCase());
    const domain = String(d.domain || d.lens || d.meta?.lens || "").toLowerCase();
    const has = (w) => tags.some((t) => t.includes(w)) || kind.includes(w);
    if (STUDIO_MIDI_EXT.test(fileName) || mime.includes("midi") || kind === "midi") return "midi";
    if (STUDIO_AUDIO_EXT.test(fileName) || mime.startsWith("audio/")) {
      if (has("stem")) return "stem";
      if (has("loop")) return "loop";
      if (has("sample")) return "sample";
      return "audio";
    }
    if (kind === "preset" || kind === "synth_preset" || kind === "drum_kit") return "preset";
    if (kind === "studio_project") return "project";
    if (STUDIO_MUSIC_KINDS.has(kind)) return kind.includes("stem") ? "stem" : kind.includes("loop") ? "loop" : kind === "sample" ? "sample" : "music-dtu";
    if (tags.some((t) => STUDIO_MUSIC_KINDS.has(t))) return "music-dtu";
    if (["studio", "music", "audio"].includes(domain) && (STUDIO_MUSIC_WORDS.test(title) || tags.some((t) => STUDIO_MUSIC_WORDS.test(t)))) return "music-dtu";
    return null;
  }
  // A placeable file URL for a library item: an explicit URL, else the stored
  // artifact's owner download route (the Studio browser fetches it with the
  // caller's session and drops it on the timeline).
  function studioLibraryItemUrl(d) {
    if (typeof d.artifact?.url === "string") return d.artifact.url;
    if (typeof d.data?.audioUrl === "string") return d.data.audioUrl;
    if (d.artifact && typeof d.artifact === "object" && (d.artifact.hash || d.artifact.diskPath || d.artifact.filename)) {
      return `/api/artifact/${encodeURIComponent(d.id)}/download`;
    }
    return null;
  }
  registerLensAction("studio", "library-browse", (ctx, _artifact, params = {}) => {
    const STATE = globalThis._concordSTATE;
    const userId = ctx?.actor?.userId || ctx?.actor?.id || ctx?.userId || null;
    if (!STATE || !userId) return { ok: true, result: { items: [], count: 0 } };
    const want = params.kind ? String(params.kind) : null;
    const q = String(params.q || "").toLowerCase().trim();
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 60));
    const items = [];
    const dtus = typeof STATE.dtus?.values === "function" ? STATE.dtus.values() : [];
    for (const d of dtus) {
      if (!d || d.tier === "shadow" || d.visibility === "internal") continue;
      const owner = d.author || d.ownerId || d.userId || d.createdBy;
      if (owner !== userId) continue;
      const k = classifyStudioMusicItem(d);
      if (!k || (want && k !== want)) continue;
      const title = String(d.title || d.name || "(untitled)");
      if (q && !title.toLowerCase().includes(q) && !(d.tags || []).some((t) => String(t).toLowerCase().includes(q))) continue;
      items.push({
        id: d.id,
        title,
        kind: k,
        bpm: typeof d.data?.bpm === "number" ? d.data.bpm : typeof d.body?.bpm === "number" ? d.body.bpm : null,
        key: typeof d.data?.key === "string" ? d.data.key : null,
        url: studioLibraryItemUrl(d),
        createdAt: d.createdAt || null,
      });
    }
    items.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return { ok: true, result: { items: items.slice(0, limit), count: items.length } };
  });

  registerLensAction("studio", "project-versions", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, String(params.id || ""));
    if (!resolved.ok) return { ok: false, error: "not found" };
    const versions = (resolved.project.versions || []).map(studioVersionMeta).reverse();
    return { ok: true, result: { versions } };
  });

  registerLensAction("studio", "project-snapshot", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, String(params.id || ""));
    if (!resolved.ok) return { ok: false, error: "not found" };
    const v = pushStudioVersion(resolved.project, String(params.label || "Snapshot").trim() || "Snapshot");
    if (!v) return { ok: false, error: "nothing to snapshot yet" };
    saveStudioState();
    return { ok: true, result: { version: studioVersionMeta(v) } };
  });

  registerLensAction("studio", "project-version-restore", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, String(params.id || ""));
    if (!resolved.ok) return { ok: false, error: "not found" };
    const project = resolved.project;
    const v = (project.versions || []).find((x) => x.id === String(params.versionId || ""));
    if (!v) return { ok: false, error: "version not found" };
    pushStudioVersion(project, `Before restoring "${v.label}"`);
    project.daw = v.daw;
    project.rev = (Number(project.rev) || 0) + 1;
    project.updatedAt = nowIsoStudio();
    persistStudioProject(resolved.ownerUserId, project);
    return { ok: true, result: { project: publicStudioProject(project) } };
  });

  registerLensAction("studio", "project-get", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveStudioProject(s, ctx, id);
    if (!resolved.ok) return { ok: false, error: "not found" };
    return { ok: true, result: { project: publicStudioProject(resolved.project) } };
  });

  registerLensAction("studio", "project-delete", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveStudioProject(s, ctx, id);
    if (!resolved.ok) return { ok: false, error: "not found" };
    s.projects.get(resolved.ownerUserId).delete(id);
    // Record the delete so a restart can't bring back a stored copy, and save
    // the whole state as before (deletes are rare).
    try { globalThis._concordStudioProjectStore?.remove?.(resolved.ownerUserId, resolved.project); } catch (_e) { /* snapshot save below still runs */ }
    saveStudioState();
    return { ok: true, result: { deleted: id } };
  });

  // ── Stem split: bring in a finished song, get vocals / drums / bass / other ──
  //
  // The song must already be stored for the project (the studio uploads every
  // imported clip as a WAV). stems-split queues a job; stems-status reports
  // it, and when it's done lists the new audio files (one per stem) that the
  // client then lays out as tracks. breakdown-get returns what was read out of
  // the song on the way: tempo, bars, key, sections, chords, drum hits, notes
  // and loops. lib/studio-stems.js has the details.

  registerLensAction("studio", "stems-available", async () => {
    const r = await stemService().available();
    return r.ok ? { ok: true, result: { available: true, model: r.model } }
      : { ok: true, result: { available: false, reason: r.reason, detail: r.detail } };
  });

  registerLensAction("studio", "stems-split", async (ctx, _artifact, params = {}) => {
    const r = await stemService().start({
      userId: studioActor(ctx), projectId: String(params.projectId || ""), assetId: String(params.assetId || ""),
    });
    return r.ok ? { ok: true, result: { job: r.job } } : { ok: false, error: r.detail, reason: r.reason };
  });

  registerLensAction("studio", "stems-status", (ctx, _artifact, params = {}) => {
    const r = stemService().status({ userId: studioActor(ctx), jobId: String(params.jobId || "") });
    return r.ok ? { ok: true, result: { job: r.job } } : { ok: false, error: r.detail, reason: r.reason };
  });

  registerLensAction("studio", "breakdown-get", async (ctx, _artifact, params = {}) => {
    const r = await stemService().breakdown({ userId: studioActor(ctx), projectId: String(params.projectId || ""), assetId: String(params.assetId || "") });
    return r.ok ? { ok: true, result: { breakdown: r.breakdown } } : { ok: false, error: r.detail, reason: r.reason };
  });

  // ── The sound library ──
  // sounds-browse lists every recorded instrument, kit, groove and effect.
  // sound-add puts one in a song: it waits on the project until the studio,
  // open now or next time, places it. sound-queue is how the studio collects
  // what is waiting and says what it has placed and saved.

  registerLensAction("studio", "sounds-browse", (_ctx, _artifact, params = {}) => {
    try {
      return { ok: true, result: browseSounds(params) };
    } catch {
      return { ok: false, error: "The list of sounds did not load." };
    }
  }, { guestRead: true });

  registerLensAction("studio", "sound-add", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, params.projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const { item, error } = readAddition(params);
    if (error) return { ok: false, error };
    const project = resolved.project;
    const waiting = Array.isArray(project.adding) ? project.adding : [];
    if (waiting.length >= MAX_WAITING) return { ok: false, error: `${MAX_WAITING} sounds are already waiting. Open the song in Studio to place them first.` };
    project.adding = [...waiting, item];
    project.updatedAt = nowIsoStudio();
    persistStudioProject(resolved.ownerUserId, project);
    return {
      ok: true,
      result: {
        added: item, waiting: project.adding.length,
        message: `${item.name} is waiting for "${project.name}". Studio places it at bar ${item.bar} within seconds if the song is open, or as soon as it is opened.`,
        openAt: `/lenses/studio?project=${encodeURIComponent(project.id)}`,
      },
    };
  });

  registerLensAction("studio", "sound-queue", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, params.projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const waiting = Array.isArray(project.adding) ? project.adding : [];
    const placed = new Set(Array.isArray(params.placed) ? params.placed.map(String) : []);
    const left = waiting.filter((x) => !placed.has(x.id));
    if (left.length !== waiting.length) {
      project.adding = left;
      persistStudioProject(resolved.ownerUserId, project);
    }
    return { ok: true, result: { waiting: left } };
  });

  // ── Tracks ──

  registerLensAction("studio", "track-add", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const resolved = resolveStudioProject(s, ctx, projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const kind = ["audio", "midi", "drum", "synth", "sample"].includes(params.kind) ? params.kind : "audio";
    const name = String(params.name || `Track ${project.tracks.length + 1}`).slice(0, 60);
    const track = {
      id: nextStudioId("trk"),
      name, kind,
      volume: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      sends: [],
      effects: [],
      clips: [],
    };
    project.tracks.push(track);
    project.updatedAt = nowIsoStudio();
    saveStudioState();
    return { ok: true, result: { track } };
  });

  registerLensAction("studio", "track-update", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const trackId = String(params.trackId || "");
    const resolved = resolveStudioProject(s, ctx, projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const track = project.tracks.find((t) => t.id === trackId);
    if (!track) return { ok: false, error: "track not found" };
    if (typeof params.volume === "number") {
      if (params.volume < 0 || params.volume > 1) return { ok: false, error: "volume 0..1" };
      track.volume = params.volume;
    }
    if (typeof params.pan === "number") {
      if (params.pan < -1 || params.pan > 1) return { ok: false, error: "pan -1..1" };
      track.pan = params.pan;
    }
    if (typeof params.muted === "boolean") track.muted = params.muted;
    if (typeof params.solo === "boolean") track.solo = params.solo;
    if (typeof params.name === "string") track.name = params.name.slice(0, 60);
    project.updatedAt = nowIsoStudio();
    saveStudioState();
    return { ok: true, result: { track } };
  });

  registerLensAction("studio", "track-delete", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const trackId = String(params.trackId || "");
    const resolved = resolveStudioProject(s, ctx, projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const idx = project.tracks.findIndex((t) => t.id === trackId);
    if (idx < 0) return { ok: false, error: "track not found" };
    project.tracks.splice(idx, 1);
    project.updatedAt = nowIsoStudio();
    saveStudioState();
    return { ok: true, result: { deleted: trackId } };
  });

  // ── Effects (per-track insert chain) ──

  registerLensAction("studio", "effect-add", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, String(params.projectId || ""));
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const track = project.tracks.find((t) => t.id === String(params.trackId || ""));
    if (!track) return { ok: false, error: "track not found" };
    const kind = ["delay", "reverb", "eq3", "compressor", "distortion"].includes(params.kind) ? params.kind : null;
    if (!kind) return { ok: false, error: "kind must be delay | reverb | eq3 | compressor | distortion" };
    const DEFAULTS = {
      delay: { timeMs: 250, feedback: 0.4, mix: 0.3 },
      reverb: { roomSize: 0.5, decay: 1.5, mix: 0.3 },
      eq3: { lowGainDb: 0, midGainDb: 0, highGainDb: 0 },
      compressor: { thresholdDb: -24, ratio: 4, attack: 0.003, release: 0.25 },
      distortion: { amount: 0.4, mix: 0.5 },
    };
    const effect = {
      id: nextStudioId("fx"),
      kind,
      params: { ...DEFAULTS[kind], ...(params.params || {}) },
      bypassed: false,
    };
    track.effects.push(effect);
    project.updatedAt = nowIsoStudio();
    saveStudioState();
    return { ok: true, result: { effect } };
  });

  registerLensAction("studio", "effect-remove", (ctx, _artifact, params = {}) => {
    const s = getStudioState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const resolved = resolveStudioProject(s, ctx, String(params.projectId || ""));
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const project = resolved.project;
    const track = project.tracks.find((t) => t.id === String(params.trackId || ""));
    if (!track) return { ok: false, error: "track not found" };
    const idx = track.effects.findIndex((e) => e.id === String(params.effectId || ""));
    if (idx < 0) return { ok: false, error: "effect not found" };
    track.effects.splice(idx, 1);
    project.updatedAt = nowIsoStudio();
    saveStudioState();
    return { ok: true, result: { deleted: params.effectId } };
  });

  // ─── Full-app parity: Logic Pro + Ableton Live 12 + Pro Tools ──────

  function uidStu(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function ensureStuBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }
  // Booth input hygiene (sections, MIDI learn, saved chains): strip control
  // characters, cap length, and read numbers only when they are genuinely
  // finite (booleans and "1e999" are not numbers here).
  function cleanStuText(v, max) {
    // eslint-disable-next-line no-control-regex
    return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
  }
  function finiteStu(v) {
    if (typeof v === "boolean" || v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  // Beat positions clamp (the Arrangement Sketch drags past zero on purpose):
  // junk reads as 0, negatives as 0, anything huge as the ceiling. Never NaN.
  function clampBeatsStu(v) {
    const n = finiteStu(v);
    return n === null ? 0 : Math.max(0, Math.min(STU_MAX_BEATS, n));
  }
  const STU_HEX = /^#[0-9a-fA-F]{6}$/;
  const STU_MAX_BEATS = 100000;
  const STU_MAX_MARKERS_PER_PROJECT = 256;
  const STU_MAX_MIDI_MAPS_PER_PROJECT = 128;
  const STU_MAX_RACKS_PER_USER = 100;
  const STU_MAX_RACK_UNITS = 24;
  // ── Collaborator-aware project/asset resolution ───────────────────
  //
  // `collab-join` lets a second user seat themselves on another user's
  // project session with no ownership check (a Figma/Google-Docs
  // share-by-link model, by design). But every mutating macro below used
  // to look its target up as `s.projects.get(studioActor(ctx))` — the
  // CALLER's own project map — so a joined guest's edits silently landed
  // nowhere (their own map has no such project) while the host's shared
  // project never changed. These helpers centralise "who actually owns
  // the canonical data for this projectId / trackId / clipId, and does
  // the caller have legitimate access to it (owns it outright, or holds
  // an active collab seat for the project that owns it)?" so every
  // mutating macro reads/writes the same place a fellow collaborator's
  // `project-get` would show. A caller who neither owns the target nor
  // holds an active collab seat for it gets the same "not found" a
  // stranger always got — joining is required, not optional, to gain
  // write access.

  // Every active collab session the caller currently belongs to (as
  // host or as a joined collaborator), as {projectId, hostUserId}
  // pairs. This is the authorization boundary: only sessions the caller
  // is an actual member of are considered, so a caller who never called
  // collab-join for a project gets nothing back for it.
  function collabMembershipsFor(state, userId) {
    if (!state.collab) return [];
    const out = [];
    for (const session of state.collab.values()) {
      if (session.collaborators.some(c => c.userId === userId)) {
        out.push({ projectId: session.projectId, hostUserId: session.hostUserId });
      }
    }
    return out;
  }

  // Resolve { ownerUserId, project } for a projectId the caller supplied
  // directly. Tries the caller's own project map first (the common,
  // non-collab case, and the host's own calls), then falls back to an
  // active collab session the caller has actually joined for that exact
  // projectId.
  function resolveStudioProject(state, ctx, projectId) {
    const userId = studioActor(ctx);
    const pid = String(projectId || "");
    if (!pid) return { ok: false, error: "projectId required" };
    const own = state.projects.get(userId)?.get(pid);
    if (own) return { ok: true, userId, ownerUserId: userId, project: own };
    const session = state.collab?.get(pid);
    if (session && session.collaborators.some(c => c.userId === userId)) {
      const hostProject = state.projects.get(session.hostUserId)?.get(pid);
      if (hostProject) return { ok: true, userId, ownerUserId: session.hostUserId, project: hostProject };
    }
    return { ok: false, userId, error: "project not found" };
  }

  // Resolve { ownerUserId, list, item } for an item living in a
  // per-owner bucket where every item carries its own `.projectId`
  // (clips, markers, sends, scenes, drumRacks, midiMaps, tempoChanges,
  // takes, recordConfigs). Searches the caller's own bucket first; if
  // not found there, searches the bucket of every host whose project the
  // caller has actively joined — and only accepts a match whose
  // `.projectId` equals THAT joined session's project, which closes the
  // hole where a guest could otherwise reach a host's *other*, unshared
  // project's items just because they happen to live in the same
  // per-owner bucket.
  function resolveOwnerBucketItem(state, ctx, bucketKey, itemId, matchFn) {
    const userId = studioActor(ctx);
    const test = matchFn || (it => it.id === itemId);
    const ownList = ensureStuBucket(state, bucketKey, userId);
    const ownItem = ownList.find(test);
    if (ownItem) return { ok: true, userId, ownerUserId: userId, list: ownList, item: ownItem };
    for (const { projectId, hostUserId } of collabMembershipsFor(state, userId)) {
      if (hostUserId === userId) continue; // already checked the caller's own bucket
      const hostList = ensureStuBucket(state, bucketKey, hostUserId);
      const hostItem = hostList.find(it => test(it) && it.projectId === projectId);
      if (hostItem) return { ok: true, userId, ownerUserId: hostUserId, list: hostList, item: hostItem };
    }
    return { ok: false, userId, error: "not found" };
  }

  // Resolve the owning project for a trackId. Tracks have no bucket of
  // their own — they live inside `project.tracks` — so this walks every
  // project the caller owns, then every project the caller has actively
  // joined via collab.
  function resolveTrackOwner(state, ctx, trackId) {
    const userId = studioActor(ctx);
    const ownMap = state.projects.get(userId);
    if (ownMap) {
      for (const project of ownMap.values()) {
        const track = project.tracks.find(t => t.id === trackId);
        if (track) return { ok: true, userId, ownerUserId: userId, projectId: project.id, project, track };
      }
    }
    for (const { projectId, hostUserId } of collabMembershipsFor(state, userId)) {
      if (hostUserId === userId) continue;
      const project = state.projects.get(hostUserId)?.get(projectId);
      const track = project?.tracks.find(t => t.id === trackId);
      if (track) return { ok: true, userId, ownerUserId: hostUserId, projectId, project, track };
    }
    return { ok: false, userId, error: "track not found" };
  }

  // Resolve the owning clip (and therefore owner userId) for a clipId.
  // Clips already carry `.projectId`, so this is just the generic
  // bucket-item resolver specialised to "clips".
  function resolveClipOwner(state, ctx, clipId) {
    return resolveOwnerBucketItem(state, ctx, "clips", clipId);
  }

  // Resolve the owning MIDI-notes bucket for a clipId (used by
  // midi-notes-add / midi-quantize / groove-apply, which only ever
  // receive a clipId, never a projectId or note id).
  function resolveNotesBucketForClip(state, ctx, clipId) {
    const clip = resolveClipOwner(state, ctx, clipId);
    if (!clip.ok) return { ok: false, userId: clip.userId, error: "clip not found" };
    return {
      ok: true,
      userId: clip.userId,
      ownerUserId: clip.ownerUserId,
      clip: clip.item,
      notes: ensureStuBucket(state, "midiNotes", clip.ownerUserId),
    };
  }

  // Resolve the owning bucket entry for a MIDI note id. Notes only carry
  // `.clipId`, not `.projectId`, so this is a two-hop resolve: find the
  // note in a reachable midiNotes bucket, then confirm its parent clip is
  // itself reachable (own, or reachable via an active collab session for
  // that exact project) before trusting the result.
  function resolveNoteOwner(state, ctx, noteId) {
    const userId = studioActor(ctx);
    const ownList = ensureStuBucket(state, "midiNotes", userId);
    const ownNote = ownList.find(n => n.id === noteId);
    if (ownNote) return { ok: true, userId, ownerUserId: userId, list: ownList, item: ownNote };
    for (const { projectId, hostUserId } of collabMembershipsFor(state, userId)) {
      if (hostUserId === userId) continue;
      const hostList = ensureStuBucket(state, "midiNotes", hostUserId);
      const hostNote = hostList.find(n => n.id === noteId);
      if (!hostNote) continue;
      const clip = ensureStuBucket(state, "clips", hostUserId).find(c => c.id === hostNote.clipId);
      if (clip && clip.projectId === projectId) return { ok: true, userId, ownerUserId: hostUserId, list: hostList, item: hostNote };
    }
    return { ok: false, userId, error: "note not found" };
  }

  // A handful of creation macros (markers-add, tempo-add, sends-set,
  // scenes-create, drumrack-create, midi-map-add, takes-add,
  // record-config-get/set, automation-add-lane, midi-notes-add) never
  // verified their projectId/trackId/clipId actually existed before this
  // fix — they trusted the opaque id string and always wrote into the
  // caller's own bucket. These two helpers preserve that exact leniency
  // for an unresolved id (still succeeds, still writes into the
  // caller's own bucket, byte-identical to the old behaviour) while
  // routing a *resolvable* id — the caller's own project/track, or one
  // they hold an active collab seat for — to its real owner's bucket.
  function resolveStudioProjectOwnerOrSelf(state, ctx, projectId) {
    const userId = studioActor(ctx);
    const resolved = resolveStudioProject(state, ctx, projectId);
    return resolved.ok ? resolved.ownerUserId : userId;
  }
  function resolveTrackOwnerOrSelf(state, ctx, trackId) {
    const userId = studioActor(ctx);
    const resolved = resolveTrackOwner(state, ctx, trackId);
    return resolved.ok ? resolved.ownerUserId : userId;
  }
  // midi-notes-add never verified the clip existed either — same
  // leniency-preserving fallback, specialised to return the resolved
  // midiNotes bucket directly (callers push straight into it).
  function resolveNotesBucketForClipOrSelf(state, ctx, clipId) {
    const userId = studioActor(ctx);
    const resolved = resolveClipOwner(state, ctx, clipId);
    const ownerUserId = resolved.ok ? resolved.ownerUserId : userId;
    return { ownerUserId, notes: ensureStuBucket(state, "midiNotes", ownerUserId) };
  }

  // Resolve the owning automation-lane bucket entry for a laneId. Lanes
  // carry `.trackId`, not `.projectId`, so authorization for a
  // not-my-own lane is confirmed via resolveTrackOwner-style project
  // membership rather than a direct projectId match.
  function resolveLaneOwner(state, ctx, laneId) {
    const userId = studioActor(ctx);
    const ownList = ensureStuBucket(state, "automation", userId);
    const ownLane = ownList.find(l => l.id === laneId);
    if (ownLane) return { ok: true, userId, ownerUserId: userId, list: ownList, item: ownLane };
    for (const { projectId, hostUserId } of collabMembershipsFor(state, userId)) {
      if (hostUserId === userId) continue;
      const hostList = ensureStuBucket(state, "automation", hostUserId);
      const hostLane = hostList.find(l => l.id === laneId);
      if (!hostLane) continue;
      const track = state.projects.get(hostUserId)?.get(projectId)?.tracks.find(t => t.id === hostLane.trackId);
      if (track) return { ok: true, userId, ownerUserId: hostUserId, list: hostList, item: hostLane };
    }
    return { ok: false, userId, error: "lane not found" };
  }

  // ── Clips (regions on the timeline) ───────────────────────────

  registerLensAction("studio", "clips-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    const trackId = params.trackId ? String(params.trackId) : null;
    const resolved = resolveStudioProject(s, ctx, projectId);
    const bucketOwner = resolved.ok ? resolved.ownerUserId : userId;
    const all = ensureStuBucket(s, "clips", bucketOwner);
    const clips = all.filter(c => c.projectId === projectId && (!trackId || c.trackId === trackId));
    return { ok: true, result: { clips } };
  });

  registerLensAction("studio", "clips-create", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const trackId = String(params.trackId || "");
    const startBeats = Math.max(0, Number(params.startBeats) || 0);
    const lengthBeats = Math.max(0.0625, Number(params.lengthBeats) || 4);
    if (!projectId || !trackId) return { ok: false, error: "projectId and trackId required" };
    const resolved = resolveStudioProject(s, ctx, projectId);
    if (!resolved.ok) return { ok: false, error: "project not found" };
    const track = resolved.project.tracks.find(t => t.id === trackId);
    if (!track) return { ok: false, error: "track not found" };
    const clip = {
      id: uidStu("clip"), projectId, trackId,
      name: String(params.name || "Clip"),
      kind: ["audio", "midi", "drum"].includes(params.kind) ? params.kind : (track.kind === "audio" ? "audio" : "midi"),
      startBeats, lengthBeats,
      audioUrl: params.audioUrl ? String(params.audioUrl) : null,
      sceneId: params.sceneId ? String(params.sceneId) : null,
      colour: String(params.colour || track.colour || "#22d3ee"),
      muted: false,
      loop: params.loop !== false,
      warpEnabled: params.warpEnabled === true,
      warpMarkers: [],
      tempoLeader: false,
      createdAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "clips", resolved.ownerUserId).push(clip);
    saveStudioState();
    return { ok: true, result: { clip } };
  });

  registerLensAction("studio", "clips-update", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "clips", id);
    if (!resolved.ok) return { ok: false, error: "clip not found" };
    const clip = resolved.item;
    if (params.name != null) clip.name = String(params.name);
    if (params.startBeats != null) clip.startBeats = Math.max(0, Number(params.startBeats));
    if (params.lengthBeats != null) clip.lengthBeats = Math.max(0.0625, Number(params.lengthBeats));
    if (params.muted != null) clip.muted = Boolean(params.muted);
    if (params.colour != null) clip.colour = String(params.colour);
    if (params.warpEnabled != null) clip.warpEnabled = Boolean(params.warpEnabled);
    saveStudioState();
    return { ok: true, result: { clip } };
  });

  registerLensAction("studio", "clips-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "clips", id);
    if (!resolved.ok) return { ok: false, error: "clip not found" };
    resolved.list.splice(resolved.list.indexOf(resolved.item), 1);
    // also remove its MIDI notes (same owner bucket as the clip itself)
    const notes = ensureStuBucket(s, "midiNotes", resolved.ownerUserId);
    for (let i = notes.length - 1; i >= 0; i--) if (notes[i].clipId === id) notes.splice(i, 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── MIDI notes (Piano Roll) ───────────────────────────────────

  registerLensAction("studio", "midi-notes-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const clipId = String(params.clipId || "");
    if (!clipId) return { ok: false, error: "clipId required" };
    const resolved = resolveNotesBucketForClip(s, ctx, clipId);
    const all = resolved.ok ? resolved.notes : ensureStuBucket(s, "midiNotes", userId);
    const notes = all.filter(n => n.clipId === clipId);
    return { ok: true, result: { notes } };
  });

  registerLensAction("studio", "midi-notes-add", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    const pitch = Math.max(0, Math.min(127, Number(params.pitch)));
    const velocity = Math.max(1, Math.min(127, Number(params.velocity) || 96));
    const startBeats = Math.max(0, Number(params.startBeats) || 0);
    const lengthBeats = Math.max(0.0625, Number(params.lengthBeats) || 0.25);
    if (!clipId || !Number.isFinite(pitch)) return { ok: false, error: "clipId and pitch 0-127 required" };
    const resolved = resolveNotesBucketForClipOrSelf(s, ctx, clipId);
    const note = {
      id: uidStu("note"), clipId, pitch, velocity, startBeats, lengthBeats,
    };
    resolved.notes.push(note);
    saveStudioState();
    return { ok: true, result: { note } };
  });

  registerLensAction("studio", "midi-notes-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveNoteOwner(s, ctx, id);
    if (!resolved.ok) return { ok: false, error: "note not found" };
    resolved.list.splice(resolved.list.indexOf(resolved.item), 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Automation lanes ──────────────────────────────────────────

  registerLensAction("studio", "automation-list", (ctx, _a, params = {}) => {
  try {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const trackId = String(params.trackId || "");
    if (!trackId) return { ok: false, error: "trackId required" };
    const resolvedTrack = resolveTrackOwner(s, ctx, trackId);
    const all = ensureStuBucket(s, "automation", resolvedTrack.ok ? resolvedTrack.ownerUserId : userId);
    const lanes = all.filter(l => l.trackId === trackId);
    return { ok: true, result: { lanes } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("studio", "automation-add-lane", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trackId = String(params.trackId || "");
    const parameter = String(params.parameter || "").trim();
    if (!trackId || !parameter) return { ok: false, error: "trackId and parameter required" };
    const lane = {
      id: uidStu("auto"), trackId, parameter,
      points: Array.isArray(params.points) ? params.points : [],
      visible: true,
      createdAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "automation", resolveTrackOwnerOrSelf(s, ctx, trackId)).push(lane);
    saveStudioState();
    return { ok: true, result: { lane } };
  });

  registerLensAction("studio", "automation-add-point", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const laneId = String(params.laneId || "");
    const timeBeats = Math.max(0, Number(params.timeBeats) || 0);
    const value = Number(params.value);
    if (!laneId || !Number.isFinite(value)) return { ok: false, error: "laneId and value required" };
    const resolved = resolveLaneOwner(s, ctx, laneId);
    if (!resolved.ok) return { ok: false, error: "lane not found" };
    const lane = resolved.item;
    lane.points.push({ id: uidStu("pt"), timeBeats, value });
    lane.points.sort((a, b) => a.timeBeats - b.timeBeats);
    saveStudioState();
    return { ok: true, result: { lane } };
  });

  registerLensAction("studio", "automation-delete-lane", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveLaneOwner(s, ctx, id);
    if (!resolved.ok) return { ok: false, error: "lane not found" };
    const list = resolved.list;
    const idx = list.indexOf(resolved.item);
    list.splice(idx, 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Bounce / render queue ─────────────────────────────────────

  registerLensAction("studio", "renders-list", (ctx, _a, _p = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const renders = ensureStuBucket(s, "renders", userId);
    return { ok: true, result: { renders: renders.slice().reverse() } };
  });

  registerLensAction("studio", "bounce", async (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    const trackId = params.trackId ? String(params.trackId) : null;
    if (!projectId) return { ok: false, error: "projectId required" };
    const resolvedProject = resolveStudioProject(s, ctx, projectId);
    if (!resolvedProject.ok) return { ok: false, error: "project not found" };
    const project = resolvedProject.project;
    const format = ["wav_24", "wav_32f", "aiff_24", "mp3_320", "flac"].includes(params.format) ? params.format : "wav_24";
    const sampleRate = [44100, 48000, 88200, 96000, 192000].includes(Number(params.sampleRate)) ? Number(params.sampleRate) : 48000;
    const stems = params.stems === true;
    const render = {
      id: uidStu("bnc"), projectId, projectName: project.name, trackId,
      format, sampleRate, stems,
      kind: trackId ? "stem" : (stems ? "stems" : "stereo_mix"),
      durationSec: Math.max(0, Number(params.durationSec) || 180),
      bouncedAt: new Date().toISOString(),
    };
    // HONEST artifact production. The mixdown is rendered CLIENT-SIDE via Web
    // Audio OfflineAudioContext (concord-frontend/lib/music/player.ts); when the
    // client POSTs the resulting `audioDataUrl` we persist the REAL bytes to
    // route_artifacts and return a working /api/artifacts/:id/download. With no
    // audioDataUrl the server cannot encode audio headless, so we report
    // status:"pending" with NO download URL — never a fabricated success.
    // (Was: status hard-set to "completed" + a /renders/*.wav URL that 404'd.)
    const db = ctx?.db;
    const decoded = params.audioDataUrl ? decodeStudioAudioDataUrl(params.audioDataUrl) : null;
    if (params.audioDataUrl && !decoded) {
      return { ok: false, error: `audioDataUrl must be a base64 audio data: URL (wav/mpeg/ogg/flac, ≤${STUDIO_AUDIO_MAX_BYTES / (1024 * 1024)} MB)` };
    }
    if (decoded && db) {
      try {
        const fileName = `${project.name.replace(/\s+/g, "_")}_${render.kind}_${Date.now()}.${decoded.ext}`;
        const art = await persistStudioRenderArtifact(db, {
          decoded, userId, fileName,
          description: `Studio bounce — ${project.name} (${render.kind})`,
          tags: ["studio_bounce", `project:${projectId}`, `format:${format}`, `creator:${userId}`],
        });
        render.status = "completed";
        render.completedAt = new Date().toISOString();
        render.artifactId = art.artifactId;
        render.sizeBytes = art.sizeBytes;
        render.mimeType = art.mimeType;
        render.downloadUrl = art.downloadUrl;
      } catch (err) {
        render.status = "failed";
        render.error = String(err?.message || err);
      }
    } else {
      render.status = "pending";
      render.reason = "needs_client_render";
    }
    ensureStuBucket(s, "renders", userId).push(render);
    saveStudioState();
    return { ok: render.status === "completed", result: { render } };
  });

  // ── Markers (timeline) ────────────────────────────────────────

  registerLensAction("studio", "markers-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const resolved = resolveStudioProject(s, ctx, projectId);
    const all = ensureStuBucket(s, "markers", resolved.ok ? resolved.ownerUserId : userId);
    const markers = all.filter(m => m.projectId === projectId).sort((a, b) => a.timeBeats - b.timeBeats);
    return { ok: true, result: { markers } };
  });

  registerLensAction("studio", "markers-add", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const name = cleanStuText(params.name, 60);
    if (!projectId || !name) return { ok: false, error: "projectId and name required" };
    const t = clampBeatsStu(params.timeBeats);
    const lengthBeats = params.lengthBeats != null ? clampBeatsStu(params.lengthBeats) : undefined;
    const bucket = ensureStuBucket(s, "markers", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    if (bucket.filter(m => m.projectId === projectId).length >= STU_MAX_MARKERS_PER_PROJECT) {
      return { ok: false, error: `a project holds at most ${STU_MAX_MARKERS_PER_PROJECT} markers` };
    }
    const marker = {
      id: uidStu("mk"), projectId, name, timeBeats: t,
      colour: STU_HEX.test(String(params.colour || "")) ? String(params.colour) : "#fbbf24",
      kind: ["section", "cue", "loop_start", "loop_end"].includes(params.kind) ? params.kind : "section",
      // A section's own length (the Arrangement Sketch reads it); absent = "until the next marker".
      ...(lengthBeats !== undefined ? { lengthBeats } : {}),
    };
    bucket.push(marker);
    saveStudioState();
    return { ok: true, result: { marker } };
  });

  registerLensAction("studio", "markers-update", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "markers", id);
    if (!resolved.ok) return { ok: false, error: "marker not found" };
    const m = resolved.item;
    // Validate everything before writing anything: a refused update changes nothing.
    const next = {};
    if (params.name != null) {
      const name = cleanStuText(params.name, 60);
      if (!name) return { ok: false, error: "name cannot be empty" };
      next.name = name;
    }
    for (const k of ["timeBeats", "lengthBeats"]) {
      if (params[k] != null) next[k] = clampBeatsStu(params[k]);
    }
    if (params.colour != null) {
      if (!STU_HEX.test(String(params.colour))) return { ok: false, error: "colour must be #rrggbb" };
      next.colour = String(params.colour);
    }
    Object.assign(m, next);
    saveStudioState();
    return { ok: true, result: { marker: m } };
  });

  registerLensAction("studio", "markers-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "markers", id);
    if (!resolved.ok) return { ok: false, error: "marker not found" };
    resolved.list.splice(resolved.list.indexOf(resolved.item), 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Tempo + time signature changes ────────────────────────────

  registerLensAction("studio", "tempo-changes", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const all = ensureStuBucket(s, "tempoChanges", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    const changes = all.filter(t => t.projectId === projectId).sort((a, b) => a.atBeats - b.atBeats);
    return { ok: true, result: { changes } };
  });

  registerLensAction("studio", "tempo-add", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const bpm = Math.max(20, Math.min(999, Number(params.bpm) || 120));
    const atBeats = Math.max(0, Number(params.atBeats) || 0);
    if (!projectId) return { ok: false, error: "projectId required" };
    const change = {
      id: uidStu("tmp"), projectId, bpm, atBeats,
      timeSignatureNum: Math.max(1, Number(params.timeSignatureNum) || 4),
      timeSignatureDen: [1, 2, 4, 8, 16].includes(Number(params.timeSignatureDen)) ? Number(params.timeSignatureDen) : 4,
    };
    ensureStuBucket(s, "tempoChanges", resolveStudioProjectOwnerOrSelf(s, ctx, projectId)).push(change);
    saveStudioState();
    return { ok: true, result: { change } };
  });

  // ── Presets library ───────────────────────────────────────────

  registerLensAction("studio", "presets-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const pluginName = params.pluginName ? String(params.pluginName) : null;
    const all = ensureStuBucket(s, "presets", userId);
    const presets = pluginName ? all.filter(p => p.pluginName === pluginName) : all;
    return { ok: true, result: { presets } };
  });

  registerLensAction("studio", "presets-save", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const name = String(params.name || "").trim();
    const pluginName = String(params.pluginName || "").trim();
    if (!name || !pluginName) return { ok: false, error: "name and pluginName required" };
    const preset = {
      id: uidStu("preset"), name, pluginName,
      category: String(params.category || "user"),
      tags: Array.isArray(params.tags) ? params.tags : [],
      paramSnapshot: typeof params.paramSnapshot === "object" ? params.paramSnapshot : {},
      createdAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "presets", userId).push(preset);
    saveStudioState();
    return { ok: true, result: { preset } };
  });

  registerLensAction("studio", "presets-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const id = String(params.id || "");
    const list = ensureStuBucket(s, "presets", userId);
    const idx = list.findIndex(p => p.id === id);
    if (idx < 0) return { ok: false, error: "preset not found" };
    list.splice(idx, 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Sends / busses (mixer routing) ────────────────────────────

  registerLensAction("studio", "sends-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const all = ensureStuBucket(s, "sends", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    const sends = all.filter(s => s.projectId === projectId);
    return { ok: true, result: { sends } };
  });

  registerLensAction("studio", "sends-set", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const fromTrackId = String(params.fromTrackId || "");
    const toTrackId = String(params.toTrackId || "");
    const levelDb = Math.max(-Infinity, Math.min(12, Number(params.levelDb) || -Infinity));
    if (!projectId || !fromTrackId || !toTrackId) return { ok: false, error: "projectId, fromTrackId, toTrackId required" };
    const all = ensureStuBucket(s, "sends", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    const existing = all.find(s => s.projectId === projectId && s.fromTrackId === fromTrackId && s.toTrackId === toTrackId);
    if (existing) {
      existing.levelDb = levelDb;
    } else {
      all.push({
        id: uidStu("send"), projectId, fromTrackId, toTrackId, levelDb,
        prePost: params.prePost === "pre" ? "pre" : "post",
      });
    }
    saveStudioState();
    return { ok: true, result: { sends: all.filter(x => x.projectId === projectId) } };
  });

  registerLensAction("studio", "sends-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "sends", id);
    if (!resolved.ok) return { ok: false, error: "send not found" };
    resolved.list.splice(resolved.list.indexOf(resolved.item), 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Session view scenes (Ableton-style clip launcher) ─────────

  registerLensAction("studio", "scenes-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const all = ensureStuBucket(s, "scenes", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    const scenes = all.filter(sc => sc.projectId === projectId).sort((a, b) => a.order - b.order);
    return { ok: true, result: { scenes } };
  });

  registerLensAction("studio", "scenes-create", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const name = String(params.name || "").trim();
    if (!projectId || !name) return { ok: false, error: "projectId and name required" };
    const ownerUserId = resolveStudioProjectOwnerOrSelf(s, ctx, projectId);
    const all = ensureStuBucket(s, "scenes", ownerUserId).filter(sc => sc.projectId === projectId);
    const scene = {
      id: uidStu("scn"), projectId, name,
      order: all.length,
      tempoBpm: params.tempoBpm != null ? Number(params.tempoBpm) : null,
      timeSignature: params.timeSignature || null,
      launchedAt: null,
      createdAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "scenes", ownerUserId).push(scene);
    saveStudioState();
    return { ok: true, result: { scene } };
  });

  registerLensAction("studio", "scenes-launch", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "scenes", id);
    if (!resolved.ok) return { ok: false, error: "scene not found" };
    const scene = resolved.item;
    scene.launchedAt = new Date().toISOString();
    // Find clips that belong to this scene and unmute; mute others on those
    // tracks — same owner bucket as the scene itself.
    const clips = ensureStuBucket(s, "clips", resolved.ownerUserId).filter(c => c.projectId === scene.projectId);
    const clipsInScene = clips.filter(c => c.sceneId === id);
    const tracksInScene = new Set(clipsInScene.map(c => c.trackId));
    for (const clip of clips) {
      if (!tracksInScene.has(clip.trackId)) continue;
      clip.muted = clip.sceneId !== id;
    }
    saveStudioState();
    return { ok: true, result: { scene, clipsLaunched: clipsInScene.length } };
  });

  // ════════════════════════════════════════════════════════════════
  //  Feature-parity backlog vs Ableton Live (2026)
  // ════════════════════════════════════════════════════════════════

  // ── Audio clip editing — warp markers, slices, fades ──────────────
  // Buffer state lives client-side (Web Audio). This persists the
  // non-destructive edit envelope on a clip: warp markers (beat→sample
  // anchors), slice points, fade-in/out, gain.

  registerLensAction("studio", "clip-warp-set", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "clips", clipId);
    if (!resolved.ok) return { ok: false, error: "clip not found" };
    const clip = resolved.item;
    const markers = Array.isArray(params.warpMarkers) ? params.warpMarkers : [];
    clip.warpMarkers = markers
      .map(m => ({
        beat: Math.max(0, Number(m.beat) || 0),
        sampleSec: Math.max(0, Number(m.sampleSec) || 0),
      }))
      .sort((a, b) => a.beat - b.beat);
    clip.warpEnabled = clip.warpMarkers.length >= 2 ? (params.warpEnabled !== false) : false;
    if (params.warpMode != null) {
      clip.warpMode = ["beats", "tones", "texture", "repitch", "complex"].includes(params.warpMode)
        ? params.warpMode : "beats";
    }
    saveStudioState();
    return { ok: true, result: { clip } };
  });

  registerLensAction("studio", "clip-slice", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "clips", clipId);
    if (!resolved.ok) return { ok: false, error: "clip not found" };
    const list = resolved.list;
    const clip = resolved.item;
    const at = Number(params.atBeats);
    if (!Number.isFinite(at) || at <= clip.startBeats || at >= clip.startBeats + clip.lengthBeats) {
      return { ok: false, error: "atBeats must fall inside the clip" };
    }
    const leftLen = at - clip.startBeats;
    const rightLen = clip.lengthBeats - leftLen;
    const right = {
      ...clip,
      id: uidStu("clip"),
      name: `${clip.name} (slice)`,
      startBeats: at,
      lengthBeats: rightLen,
      warpMarkers: (clip.warpMarkers || []).filter(m => m.beat >= leftLen).map(m => ({ ...m, beat: m.beat - leftLen })),
      fadeInBeats: 0,
      createdAt: new Date().toISOString(),
    };
    clip.lengthBeats = leftLen;
    clip.warpMarkers = (clip.warpMarkers || []).filter(m => m.beat <= leftLen);
    clip.fadeOutBeats = 0;
    list.push(right);
    saveStudioState();
    return { ok: true, result: { left: clip, right } };
  });

  registerLensAction("studio", "clip-fade-set", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "clips", clipId);
    if (!resolved.ok) return { ok: false, error: "clip not found" };
    const clip = resolved.item;
    const cap = clip.lengthBeats;
    if (params.fadeInBeats != null) clip.fadeInBeats = Math.max(0, Math.min(cap, Number(params.fadeInBeats) || 0));
    if (params.fadeOutBeats != null) clip.fadeOutBeats = Math.max(0, Math.min(cap, Number(params.fadeOutBeats) || 0));
    if (params.fadeInCurve != null) clip.fadeInCurve = ["linear", "exp", "log", "scurve"].includes(params.fadeInCurve) ? params.fadeInCurve : "linear";
    if (params.fadeOutCurve != null) clip.fadeOutCurve = ["linear", "exp", "log", "scurve"].includes(params.fadeOutCurve) ? params.fadeOutCurve : "linear";
    if (params.gainDb != null) clip.gainDb = Math.max(-60, Math.min(12, Number(params.gainDb) || 0));
    saveStudioState();
    return { ok: true, result: { clip } };
  });

  // ── Sampler / Drum-rack instrument ────────────────────────────────
  // 16-pad rack; each pad maps a sample DTU + a velocity/key zone.

  registerLensAction("studio", "drumrack-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = params.projectId ? String(params.projectId) : null;
    // No projectId scopes to the caller's OWN racks across all their
    // projects (unchanged) — a joined guest's shared racks only surface
    // when they filter by the specific shared projectId.
    const bucketOwner = projectId ? resolveStudioProjectOwnerOrSelf(s, ctx, projectId) : userId;
    const racks = ensureStuBucket(s, "drumRacks", bucketOwner)
      .filter(r => !projectId || r.projectId === projectId);
    return { ok: true, result: { racks } };
  });

  registerLensAction("studio", "drumrack-create", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const name = String(params.name || "").trim();
    if (!projectId || !name) return { ok: false, error: "projectId and name required" };
    const padCount = [8, 16, 32].includes(Number(params.padCount)) ? Number(params.padCount) : 16;
    const rack = {
      id: uidStu("rack"), projectId, name,
      kind: params.kind === "sampler" ? "sampler" : "drumrack",
      pads: Array.from({ length: padCount }, (_, i) => ({
        index: i,
        label: `Pad ${i + 1}`,
        sampleUrl: null,
        sampleDtuId: null,
        gainDb: 0,
        pan: 0,
        tuneSemitones: 0,
        loop: false,
        reverse: false,
        chokeGroup: 0,
        velLow: 1, velHigh: 127,
        keyLow: 0, keyHigh: 127,
        rootNote: 60,
      })),
      createdAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "drumRacks", resolveStudioProjectOwnerOrSelf(s, ctx, projectId)).push(rack);
    saveStudioState();
    return { ok: true, result: { rack } };
  });

  registerLensAction("studio", "drumrack-pad-assign", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rackId = String(params.rackId || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "drumRacks", rackId);
    if (!resolved.ok) return { ok: false, error: "rack not found" };
    const rack = resolved.item;
    const idx = Number(params.padIndex);
    const pad = rack.pads[idx];
    if (!pad) return { ok: false, error: "pad index out of range" };
    if (params.label != null) pad.label = String(params.label).slice(0, 40);
    if (params.sampleUrl != null) pad.sampleUrl = params.sampleUrl ? String(params.sampleUrl) : null;
    if (params.sampleDtuId != null) pad.sampleDtuId = params.sampleDtuId ? String(params.sampleDtuId) : null;
    if (params.gainDb != null) pad.gainDb = Math.max(-60, Math.min(12, Number(params.gainDb) || 0));
    if (params.pan != null) pad.pan = Math.max(-1, Math.min(1, Number(params.pan) || 0));
    if (params.tuneSemitones != null) pad.tuneSemitones = Math.max(-48, Math.min(48, Number(params.tuneSemitones) || 0));
    if (params.loop != null) pad.loop = Boolean(params.loop);
    if (params.reverse != null) pad.reverse = Boolean(params.reverse);
    if (params.chokeGroup != null) pad.chokeGroup = Math.max(0, Math.min(8, Number(params.chokeGroup) || 0));
    if (params.velLow != null) pad.velLow = Math.max(1, Math.min(127, Number(params.velLow) || 1));
    if (params.velHigh != null) pad.velHigh = Math.max(1, Math.min(127, Number(params.velHigh) || 127));
    if (params.keyLow != null) pad.keyLow = Math.max(0, Math.min(127, Number(params.keyLow) || 0));
    if (params.keyHigh != null) pad.keyHigh = Math.max(0, Math.min(127, Number(params.keyHigh) || 127));
    if (params.rootNote != null) pad.rootNote = Math.max(0, Math.min(127, Number(params.rootNote) || 60));
    saveStudioState();
    return { ok: true, result: { rack } };
  });

  registerLensAction("studio", "drumrack-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "drumRacks", id);
    if (!resolved.ok) return { ok: false, error: "rack not found" };
    resolved.list.splice(resolved.list.indexOf(resolved.item), 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Effects rack — EQ / compressor / reverb / delay parametric ─────
  // A standalone reusable effect chain (preset-able) with full param
  // surfaces. effect-add above adds an insert; this stores rack presets.

  const FX_PARAM_SCHEMA = {
    eq: { bands: "array", lowGainDb: [-24, 24], midGainDb: [-24, 24], highGainDb: [-24, 24], lowFreqHz: [20, 1000], highFreqHz: [1000, 20000] },
    compressor: { thresholdDb: [-60, 0], ratio: [1, 20], attackMs: [0.1, 300], releaseMs: [5, 2000], kneeDb: [0, 40], makeupDb: [0, 24] },
    reverb: { decaySec: [0.1, 12], preDelayMs: [0, 250], dampingHz: [200, 18000], mix: [0, 1], roomSize: [0, 1] },
    delay: { timeMs: [10, 2000], feedback: [0, 0.95], mix: [0, 1], pingPong: "bool", syncDivision: "string" },
  };

  registerLensAction("studio", "fx-rack-list", (ctx, _a, _p = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    return { ok: true, result: { racks: ensureStuBucket(s, "fxRacks", userId), schema: FX_PARAM_SCHEMA } };
  });

  registerLensAction("studio", "fx-rack-save", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const name = cleanStuText(params.name, 60);
    if (!name) return { ok: false, error: "name required" };
    const units = Array.isArray(params.units) ? params.units : [];
    if (units.length === 0) return { ok: false, error: "at least one effect unit required" };
    if (units.length > STU_MAX_RACK_UNITS) return { ok: false, error: `a rack holds at most ${STU_MAX_RACK_UNITS} units` };
    // The four classic rack types plus every device the Studio DAW runs, so
    // the Booth can save a track's real chain and load it back unchanged.
    const VALID = [
      "eq", "compressor", "reverb", "delay",
      "eq3", "eq8", "parametricEQ", "multibandCompressor", "limiter", "gate", "deesser",
      "convolutionReverb", "pingPongDelay", "distortion", "overdrive", "bitcrusher", "waveshaper",
      "chorus", "phaser", "flanger", "tremolo", "vibrato", "filter", "autoFilter", "autoWah",
      "stereoWidener", "pan", "utility", "pitchShift", "frequencyShifter", "pitchCorrect",
    ];
    const cleanUnits = [];
    for (const u of units) {
      if (!u || typeof u !== "object" || !VALID.includes(u.type)) return { ok: false, error: `unit type must be ${VALID.join(" | ")}` };
      const p = {};
      const src = u.params && typeof u.params === "object" && !Array.isArray(u.params) ? u.params : {};
      for (const [k, v] of Object.entries(src).slice(0, 48)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)) continue;
        if (typeof v === "boolean") p[k] = v;
        else if (typeof v === "number") { if (Number.isFinite(v)) p[k] = v; }
        else if (typeof v === "string") p[k] = cleanStuText(v, 64);
        else if (k === "bands" && Array.isArray(v)) p[k] = v.slice(0, 16).filter(b => b && typeof b === "object");
      }
      const wet = finiteStu(u.wet);
      cleanUnits.push({
        id: uidStu("fxu"),
        type: u.type,
        ...(u.name != null && cleanStuText(u.name, 40) ? { name: cleanStuText(u.name, 40) } : {}),
        bypassed: u.bypassed === true,
        wet: wet === null ? 1 : Math.max(0, Math.min(1, wet)),
        params: p,
      });
    }
    const racks = ensureStuBucket(s, "fxRacks", userId);
    if (racks.length >= STU_MAX_RACKS_PER_USER) return { ok: false, error: `you can keep at most ${STU_MAX_RACKS_PER_USER} saved chains` };
    const rack = { id: uidStu("fxrack"), name, units: cleanUnits, createdAt: new Date().toISOString() };
    racks.push(rack);
    saveStudioState();
    return { ok: true, result: { rack } };
  });

  registerLensAction("studio", "fx-rack-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const id = String(params.id || "");
    const list = ensureStuBucket(s, "fxRacks", userId);
    const idx = list.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "rack not found" };
    list.splice(idx, 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── MIDI controller mappings (Web MIDI) ───────────────────────────
  // Persists CC#/note → parameter assignments. Live note input itself
  // is handled by the browser Web MIDI API; this stores the map.

  registerLensAction("studio", "midi-map-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = params.projectId ? String(params.projectId) : null;
    const bucketOwner = projectId ? resolveStudioProjectOwnerOrSelf(s, ctx, projectId) : userId;
    const maps = ensureStuBucket(s, "midiMaps", bucketOwner)
      .filter(m => !projectId || m.projectId === projectId);
    return { ok: true, result: { maps } };
  });

  registerLensAction("studio", "midi-map-add", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const target = cleanStuText(params.target, 120);
    if (!projectId || !target) return { ok: false, error: "projectId and target required" };
    const msgType = ["cc", "note", "pitchbend", "program"].includes(params.msgType) ? params.msgType : "cc";
    const int = (v, hi) => { const n = finiteStu(v); return n === null ? 0 : Math.max(0, Math.min(hi, Math.round(n))); };
    const lo = finiteStu(params.rangeMin);
    const hi = finiteStu(params.rangeMax);
    const map = {
      id: uidStu("mmap"), projectId, target,
      msgType,
      controller: int(params.controller, 127),
      channel: int(params.channel, 15),
      rangeMin: lo === null ? 0 : lo,
      rangeMax: hi === null ? 1 : hi,
      deviceName: cleanStuText(params.deviceName, 80) || "any",
      createdAt: new Date().toISOString(),
    };
    const bucket = ensureStuBucket(s, "midiMaps", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    // MIDI learn semantics: one control drives one target and one target
    // listens to one control, so re-learning either replaces the old map.
    let replaced = 0;
    for (let i = bucket.length - 1; i >= 0; i--) {
      const m = bucket[i];
      if (m.projectId !== projectId) continue;
      const sameControl = m.msgType === map.msgType && m.controller === map.controller && m.channel === map.channel;
      if (sameControl || m.target === map.target) { bucket.splice(i, 1); replaced++; }
    }
    if (bucket.filter(m => m.projectId === projectId).length >= STU_MAX_MIDI_MAPS_PER_PROJECT) {
      return { ok: false, error: `a project holds at most ${STU_MAX_MIDI_MAPS_PER_PROJECT} MIDI maps` };
    }
    bucket.push(map);
    saveStudioState();
    return { ok: true, result: { map, replaced } };
  });

  registerLensAction("studio", "midi-map-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "midiMaps", id);
    if (!resolved.ok) return { ok: false, error: "map not found" };
    const list = resolved.list;
    list.splice(list.indexOf(resolved.item), 1);
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Quantization — MIDI notes + groove ────────────────────────────
  // Snaps a clip's MIDI note start beats (and optionally lengths) to a
  // grid, with strength (0..1) and optional swing.

  registerLensAction("studio", "midi-quantize", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    if (!clipId) return { ok: false, error: "clipId required" };
    const grid = Number(params.gridBeats);
    if (!Number.isFinite(grid) || grid <= 0) return { ok: false, error: "gridBeats must be > 0" };
    const strength = Math.max(0, Math.min(1, params.strength != null ? Number(params.strength) : 1));
    const swing = Math.max(0, Math.min(0.75, Number(params.swing) || 0));
    const quantizeLength = params.quantizeLength === true;
    const notes = resolveNotesBucketForClipOrSelf(s, ctx, clipId).notes.filter(n => n.clipId === clipId);
    if (notes.length === 0) return { ok: false, error: "clip has no notes to quantize" };
    let moved = 0;
    for (const n of notes) {
      const slot = Math.round(n.startBeats / grid);
      let target = slot * grid;
      // swing: shift every odd grid slot later
      if (swing > 0 && slot % 2 === 1) target += grid * swing;
      const next = n.startBeats + (target - n.startBeats) * strength;
      if (Math.abs(next - n.startBeats) > 1e-6) moved++;
      n.startBeats = Math.max(0, Number(next.toFixed(6)));
      if (quantizeLength) {
        const lenSlots = Math.max(1, Math.round(n.lengthBeats / grid));
        const tgtLen = lenSlots * grid;
        n.lengthBeats = Math.max(0.0625, Number((n.lengthBeats + (tgtLen - n.lengthBeats) * strength).toFixed(6)));
      }
    }
    saveStudioState();
    return { ok: true, result: { clipId, quantized: notes.length, moved, gridBeats: grid, strength, swing } };
  });

  registerLensAction("studio", "groove-list", (_ctx, _a, _p = {}) => {
    // Built-in groove templates — algorithmic groove definitions
    // (timing/velocity offset parameters), not seeded user data.
    const BUILTIN = [
      { id: "straight", name: "Straight", swing: 0, velAccent: 0 },
      { id: "swing-8-16", name: "8th Swing 16%", swing: 0.16, velAccent: 0.05 },
      { id: "swing-8-33", name: "8th Swing 33%", swing: 0.33, velAccent: 0.08 },
      { id: "swing-8-50", name: "8th Swing 50% (triplet)", swing: 0.5, velAccent: 0.1 },
      { id: "mpc-58", name: "MPC 58%", swing: 0.32, velAccent: 0.12 },
      { id: "laidback", name: "Laid Back", swing: 0.12, velAccent: -0.05 },
    ];
    return { ok: true, result: { grooves: BUILTIN } };
  }, { guestRead: true });

  registerLensAction("studio", "groove-apply", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clipId = String(params.clipId || "");
    const swing = Math.max(0, Math.min(0.75, Number(params.swing) || 0));
    const velAccent = Math.max(-0.5, Math.min(0.5, Number(params.velAccent) || 0));
    const grid = Number(params.gridBeats) || 0.5;
    if (!clipId) return { ok: false, error: "clipId required" };
    const notes = resolveNotesBucketForClipOrSelf(s, ctx, clipId).notes.filter(n => n.clipId === clipId);
    if (notes.length === 0) return { ok: false, error: "clip has no notes" };
    for (const n of notes) {
      const slot = Math.round(n.startBeats / grid);
      if (swing > 0 && slot % 2 === 1) {
        n.startBeats = Math.max(0, Number((slot * grid + grid * swing).toFixed(6)));
      }
      if (velAccent !== 0) {
        const onBeat = slot % 2 === 0;
        const delta = onBeat ? velAccent : -velAccent;
        n.velocity = Math.max(1, Math.min(127, Math.round(n.velocity * (1 + delta))));
      }
    }
    saveStudioState();
    return { ok: true, result: { clipId, grooved: notes.length, swing, velAccent } };
  });

  // ── Recording config — metronome / count-in / loop takes ──────────

  registerLensAction("studio", "record-config-get", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const all = ensureStuBucket(s, "recordConfigs", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    let cfg = all.find(c => c.projectId === projectId);
    if (!cfg) {
      cfg = {
        id: uidStu("rcfg"), projectId,
        metronomeEnabled: true,
        metronomeVolume: 0.7,
        countInBars: 1,
        loopRecord: false,
        compMode: false,
        punchInBeats: null,
        punchOutBeats: null,
      };
      all.push(cfg);
      saveStudioState();
    }
    return { ok: true, result: { config: cfg } };
  });

  registerLensAction("studio", "record-config-set", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    const all = ensureStuBucket(s, "recordConfigs", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    let cfg = all.find(c => c.projectId === projectId);
    if (!cfg) {
      cfg = { id: uidStu("rcfg"), projectId, metronomeEnabled: true, metronomeVolume: 0.7, countInBars: 1, loopRecord: false, compMode: false, punchInBeats: null, punchOutBeats: null };
      all.push(cfg);
    }
    if (params.metronomeEnabled != null) cfg.metronomeEnabled = Boolean(params.metronomeEnabled);
    if (params.metronomeVolume != null) cfg.metronomeVolume = Math.max(0, Math.min(1, Number(params.metronomeVolume) || 0));
    if (params.countInBars != null) cfg.countInBars = Math.max(0, Math.min(4, Math.round(Number(params.countInBars) || 0)));
    if (params.loopRecord != null) cfg.loopRecord = Boolean(params.loopRecord);
    if (params.compMode != null) cfg.compMode = Boolean(params.compMode);
    if (params.punchInBeats !== undefined) cfg.punchInBeats = params.punchInBeats == null ? null : Math.max(0, Number(params.punchInBeats));
    if (params.punchOutBeats !== undefined) cfg.punchOutBeats = params.punchOutBeats == null ? null : Math.max(0, Number(params.punchOutBeats));
    saveStudioState();
    return { ok: true, result: { config: cfg } };
  });

  registerLensAction("studio", "takes-list", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trackId = String(params.trackId || "");
    if (!trackId) return { ok: false, error: "trackId required" };
    const takes = ensureStuBucket(s, "takes", resolveTrackOwnerOrSelf(s, ctx, trackId))
      .filter(t => t.trackId === trackId)
      .sort((a, b) => a.takeNumber - b.takeNumber);
    return { ok: true, result: { takes } };
  });

  registerLensAction("studio", "takes-add", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const trackId = String(params.trackId || "");
    if (!projectId || !trackId) return { ok: false, error: "projectId and trackId required" };
    const all = ensureStuBucket(s, "takes", resolveStudioProjectOwnerOrSelf(s, ctx, projectId));
    const existing = all.filter(t => t.trackId === trackId);
    const take = {
      id: uidStu("take"), projectId, trackId,
      takeNumber: existing.length + 1,
      name: String(params.name || `Take ${existing.length + 1}`),
      audioUrl: params.audioUrl ? String(params.audioUrl) : null,
      mediaDtuId: params.mediaDtuId ? String(params.mediaDtuId) : null,
      durationSec: Math.max(0, Number(params.durationSec) || 0),
      startBeats: Math.max(0, Number(params.startBeats) || 0),
      selected: existing.length === 0,
      createdAt: new Date().toISOString(),
    };
    all.push(take);
    saveStudioState();
    return { ok: true, result: { take } };
  });

  registerLensAction("studio", "takes-comp-select", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "takes", id);
    if (!resolved.ok) return { ok: false, error: "take not found" };
    const take = resolved.item;
    for (const t of resolved.list) {
      if (t.trackId === take.trackId) t.selected = t.id === id;
    }
    saveStudioState();
    return { ok: true, result: { selected: id, trackId: take.trackId } };
  });

  registerLensAction("studio", "takes-delete", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const resolved = resolveOwnerBucketItem(s, ctx, "takes", id);
    if (!resolved.ok) return { ok: false, error: "take not found" };
    const all = resolved.list;
    const idx = all.indexOf(resolved.item);
    const wasSelected = all[idx].selected;
    const trackId = all[idx].trackId;
    all.splice(idx, 1);
    if (wasSelected) {
      const remaining = all.filter(t => t.trackId === trackId);
      if (remaining[0]) remaining[0].selected = true;
    }
    saveStudioState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Stem / multi-track export + project import/export ─────────────

  registerLensAction("studio", "export-stems", async (ctx, _a, params = {}) => {
  try {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    const resolvedProject = resolveStudioProject(s, ctx, projectId);
    if (!resolvedProject.ok) return { ok: false, error: "project not found" };
    const project = resolvedProject.project;
    if (!project.tracks || project.tracks.length === 0) return { ok: false, error: "project has no tracks to export" };
    const format = ["wav_24", "wav_32f", "aiff_24", "flac"].includes(params.format) ? params.format : "wav_24";
    const sampleRate = [44100, 48000, 88200, 96000].includes(Number(params.sampleRate)) ? Number(params.sampleRate) : 48000;
    const db = ctx?.db;
    // HONEST stem export. The client renders each track buffer (OfflineAudioContext)
    // and POSTs `params.stems = [{ trackId, audioDataUrl }]`. We persist each to
    // route_artifacts and return REAL per-stem /api/artifacts/:id/download URLs.
    // Tracks with no supplied buffer are reported status:"pending" (no fabricated
    // URL); the job is "completed" only if EVERY track produced a real artifact.
    // (Was: every stem got a string-built /renders/... URL pointing at nothing.)
    const supplied = new Map();
    if (Array.isArray(params.stems)) {
      for (const sIn of params.stems) {
        if (sIn && typeof sIn === "object" && sIn.trackId && typeof sIn.audioDataUrl === "string") {
          supplied.set(String(sIn.trackId), sIn.audioDataUrl);
        }
      }
    }
    const ts = Date.now();
    const stems = [];
    let producedCount = 0;
    for (let i = 0; i < project.tracks.length; i++) {
      const t = project.tracks[i];
      const dataUrl = supplied.get(String(t.id));
      const decoded = dataUrl ? decodeStudioAudioDataUrl(dataUrl) : null;
      if (decoded && db) {
        try {
          const fileName = `${project.name.replace(/\s+/g, "_")}_${ts}_${String(i + 1).padStart(2, "0")}_${t.name.replace(/\s+/g, "_")}.${decoded.ext}`;
          const art = await persistStudioRenderArtifact(db, {
            decoded, userId, fileName,
            description: `Studio stem — ${project.name} / ${t.name}`,
            tags: ["studio_stem", `project:${projectId}`, `track:${t.id}`, `creator:${userId}`],
          });
          stems.push({ trackId: t.id, trackName: t.name, index: i, status: "completed", artifactId: art.artifactId, sizeBytes: art.sizeBytes, downloadUrl: art.downloadUrl });
          producedCount++;
        } catch (err) {
          stems.push({ trackId: t.id, trackName: t.name, index: i, status: "failed", error: String(err?.message || err) });
        }
      } else if (dataUrl && !decoded) {
        stems.push({ trackId: t.id, trackName: t.name, index: i, status: "failed", error: "invalid audioDataUrl" });
      } else {
        stems.push({ trackId: t.id, trackName: t.name, index: i, status: "pending", reason: "needs_client_render" });
      }
    }
    const allProduced = producedCount === project.tracks.length;
    const job = {
      id: uidStu("stemexp"), projectId, projectName: project.name,
      format, sampleRate, stemCount: stems.length, producedCount, stems,
      status: allProduced ? "completed" : "pending",
      exportedAt: new Date().toISOString(),
    };
    ensureStuBucket(s, "renders", userId).push({
      id: job.id, projectId, projectName: project.name, trackId: null,
      format, sampleRate, stems: true, kind: "stems",
      durationSec: 0, status: job.status,
      stemCount: stems.length, producedCount,
      bouncedAt: job.exportedAt,
      ...(allProduced ? { completedAt: job.exportedAt } : { reason: "needs_client_render" }),
    });
    saveStudioState();
    return { ok: allProduced, result: { job } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("studio", "project-export", (ctx, _a, params = {}) => {
  try {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const resolvedProject = resolveStudioProject(s, ctx, projectId);
    if (!resolvedProject.ok) return { ok: false, error: "project not found" };
    const project = resolvedProject.project;
    const ownerUserId = resolvedProject.ownerUserId;
    const clips = ensureStuBucket(s, "clips", ownerUserId).filter(c => c.projectId === projectId);
    const clipIds = new Set(clips.map(c => c.id));
    const midiNotes = ensureStuBucket(s, "midiNotes", ownerUserId).filter(n => clipIds.has(n.clipId));
    const trackIds = new Set((project.tracks || []).map(t => t.id));
    const automation = ensureStuBucket(s, "automation", ownerUserId).filter(l => trackIds.has(l.trackId));
    const bundle = {
      format: "concord-studio-project/v1",
      exportedAt: new Date().toISOString(),
      project,
      clips,
      midiNotes,
      automation,
      markers: ensureStuBucket(s, "markers", ownerUserId).filter(m => m.projectId === projectId),
      tempoChanges: ensureStuBucket(s, "tempoChanges", ownerUserId).filter(t => t.projectId === projectId),
      scenes: ensureStuBucket(s, "scenes", ownerUserId).filter(sc => sc.projectId === projectId),
      sends: ensureStuBucket(s, "sends", ownerUserId).filter(x => x.projectId === projectId),
      drumRacks: ensureStuBucket(s, "drumRacks", ownerUserId).filter(r => r.projectId === projectId),
      midiMaps: ensureStuBucket(s, "midiMaps", ownerUserId).filter(m => m.projectId === projectId),
    };
    return { ok: true, result: { bundle } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("studio", "project-import", (ctx, _a, params = {}) => {
  try {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const bundle = params.bundle;
    if (!bundle || typeof bundle !== "object") return { ok: false, error: "bundle required" };
    if (bundle.format !== "concord-studio-project/v1") return { ok: false, error: "unrecognised bundle format" };
    if (!bundle.project || !bundle.project.name) return { ok: false, error: "bundle missing project" };
    // Re-ID everything so import never collides with existing rows.
    const newProjectId = nextStudioId("proj");
    const trackIdMap = new Map();
    const tracks = (bundle.project.tracks || []).map(t => {
      const nid = uidStu("trk");
      trackIdMap.set(t.id, nid);
      return { ...t, id: nid, clips: [] };
    });
    const project = {
      ...bundle.project,
      id: newProjectId,
      name: `${bundle.project.name} (imported)`.slice(0, 80),
      tracks,
      createdAt: nowIsoStudio(),
      updatedAt: nowIsoStudio(),
    };
    if (!s.projects.has(userId)) s.projects.set(userId, new Map());
    s.projects.get(userId).set(newProjectId, project);
    const clipIdMap = new Map();
    const clipList = ensureStuBucket(s, "clips", userId);
    for (const c of (bundle.clips || [])) {
      const nid = uidStu("clip");
      clipIdMap.set(c.id, nid);
      clipList.push({ ...c, id: nid, projectId: newProjectId, trackId: trackIdMap.get(c.trackId) || c.trackId });
    }
    const noteList = ensureStuBucket(s, "midiNotes", userId);
    for (const n of (bundle.midiNotes || [])) {
      if (clipIdMap.has(n.clipId)) noteList.push({ ...n, id: uidStu("note"), clipId: clipIdMap.get(n.clipId) });
    }
    const autoList = ensureStuBucket(s, "automation", userId);
    for (const l of (bundle.automation || [])) {
      if (trackIdMap.has(l.trackId)) autoList.push({ ...l, id: uidStu("auto"), trackId: trackIdMap.get(l.trackId) });
    }
    const markerList = ensureStuBucket(s, "markers", userId);
    for (const m of (bundle.markers || [])) markerList.push({ ...m, id: uidStu("mk"), projectId: newProjectId });
    saveStudioState();
    return {
      ok: true,
      result: {
        project,
        imported: {
          tracks: tracks.length,
          clips: clipIdMap.size,
          notes: (bundle.midiNotes || []).length,
          markers: (bundle.markers || []).length,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Real-time collaboration on a project ──────────────────────────
  // A live session: collaborators + an append-only edit log + per-user
  // cursor/selection presence. Frontend polls the session for changes.

  registerLensAction("studio", "collab-session-get", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    if (!projectId) return { ok: false, error: "projectId required" };
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    if (!session) return { ok: true, result: { session: null } };
    // prune stale presence (90s)
    const cutoff = Date.now() - 90_000;
    session.collaborators = session.collaborators.filter(c => c.lastSeen >= cutoff || c.userId === session.hostUserId);
    return { ok: true, result: { session } };
  });

  registerLensAction("studio", "collab-session-start", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    const project = s.projects.get(userId)?.get(projectId);
    if (!project) return { ok: false, error: "project not found" };
    if (!s.collab) s.collab = new Map();
    let session = s.collab.get(projectId);
    if (!session) {
      session = {
        id: uidStu("collab"), projectId, projectName: project.name,
        hostUserId: userId,
        collaborators: [],
        editLog: [],
        startedAt: new Date().toISOString(),
      };
      s.collab.set(projectId, session);
    }
    if (!session.collaborators.find(c => c.userId === userId)) {
      session.collaborators.push({
        userId,
        displayName: String(params.displayName || userId),
        role: "host",
        colour: String(params.colour || "#a855f7"),
        cursorBeats: 0,
        selectionTrackId: null,
        joinedAt: Date.now(),
        lastSeen: Date.now(),
      });
    }
    saveStudioState();
    return { ok: true, result: { session } };
  });

  registerLensAction("studio", "collab-join", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    if (!session) return { ok: false, error: "no active session — host must start one" };
    let me = session.collaborators.find(c => c.userId === userId);
    if (!me) {
      const colours = ["#22d3ee", "#f59e0b", "#10b981", "#ec4899", "#3b82f6", "#f43f5e"];
      me = {
        userId,
        displayName: String(params.displayName || userId),
        role: "editor",
        colour: String(params.colour || colours[session.collaborators.length % colours.length]),
        cursorBeats: 0,
        selectionTrackId: null,
        joinedAt: Date.now(),
        lastSeen: Date.now(),
      };
      session.collaborators.push(me);
    } else {
      me.lastSeen = Date.now();
    }
    saveStudioState();
    return { ok: true, result: { session } };
  });

  registerLensAction("studio", "collab-presence", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    if (!session) return { ok: true, result: { collaborators: [], session: null } };
    const me = session.collaborators.find(c => c.userId === userId);
    if (!me) return { ok: false, error: "not a collaborator — join first" };
    me.lastSeen = Date.now();
    if (params.cursorBeats != null) me.cursorBeats = Math.max(0, Number(params.cursorBeats) || 0);
    if (params.selectionTrackId !== undefined) me.selectionTrackId = params.selectionTrackId ? String(params.selectionTrackId) : null;
    saveStudioState();
    return { ok: true, result: { collaborators: session.collaborators } };
  });

  registerLensAction("studio", "collab-edit", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    const op = String(params.op || "").trim();
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    // Edits are logged to a live session only. With no session open there is
    // nothing to log, which is the normal solo case, not a failure.
    if (!session) return { ok: true, result: { logged: false, reason: "no active session" } };
    if (!session.collaborators.find(c => c.userId === userId)) return { ok: false, error: "not a collaborator" };
    if (!op) return { ok: false, error: "op required" };
    const entry = {
      seq: session.editLog.length + 1,
      userId, op,
      target: params.target ? String(params.target) : null,
      detail: typeof params.detail === "object" && params.detail ? params.detail : {},
      at: new Date().toISOString(),
    };
    session.editLog.push(entry);
    if (session.editLog.length > 500) session.editLog.splice(0, session.editLog.length - 500);
    saveStudioState();
    return { ok: true, result: { logged: true, entry, logLength: session.editLog.length } };
  });

  registerLensAction("studio", "collab-since", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projectId = String(params.projectId || "");
    const sinceSeq = Math.max(0, Number(params.sinceSeq) || 0);
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    if (!session) return { ok: true, result: { entries: [], latestSeq: 0 } };
    const entries = session.editLog.filter(e => e.seq > sinceSeq);
    return {
      ok: true,
      result: {
        entries,
        latestSeq: session.editLog.length,
        collaborators: session.collaborators,
      },
    };
  });

  registerLensAction("studio", "collab-leave", (ctx, _a, params = {}) => {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projectId = String(params.projectId || "");
    if (!s.collab) s.collab = new Map();
    const session = s.collab.get(projectId);
    if (!session) return { ok: false, error: "no active session" };
    session.collaborators = session.collaborators.filter(c => c.userId !== userId);
    if (session.collaborators.length === 0) {
      s.collab.delete(projectId);
      saveStudioState();
      return { ok: true, result: { left: userId, sessionClosed: true } };
    }
    if (session.hostUserId === userId) {
      session.hostUserId = session.collaborators[0].userId;
      session.collaborators[0].role = "host";
    }
    saveStudioState();
    return { ok: true, result: { left: userId, sessionClosed: false } };
  });

  // ── Dashboard summary (DawShell data source) ──────────────────

  registerLensAction("studio", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getStudioState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = studioActor(ctx);
    const projects = s.projects.get(userId) ? Array.from(s.projects.get(userId).values()) : [];
    const clips = ensureStuBucket(s, "clips", userId);
    const renders = ensureStuBucket(s, "renders", userId);
    const presets = ensureStuBucket(s, "presets", userId);
    const drumRacks = ensureStuBucket(s, "drumRacks", userId);
    const fxRacks = ensureStuBucket(s, "fxRacks", userId);
    const totalTracks = projects.reduce((sum, p) => sum + (p.tracks?.length || 0), 0);
    const audioClips = clips.filter(c => c.kind === "audio").length;
    const midiClips = clips.filter(c => c.kind === "midi" || c.kind === "drum").length;
    const activeCollab = s.collab ? s.collab.size : 0;
    return {
      ok: true,
      result: {
        projectCount: projects.length,
        totalTracks,
        totalClips: clips.length,
        audioClips,
        midiClips,
        rendersCompleted: renders.filter(r => r.status === "completed").length,
        rendersQueued: renders.filter(r => r.status === "queued").length,
        presetsCount: presets.length,
        drumRacksCount: drumRacks.length,
        fxRacksCount: fxRacks.length,
        activeCollabSessions: activeCollab,
        latestProject: projects.length > 0
          ? projects.slice().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0]
          : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Content-engine bridge: publish a studio project as adaptive music ──
  //
  // Studio renders audio client-side via Web Audio API; this macro
  // takes the bounced reference stem (data URL) + the project manifest
  // (tracks/clips/fx as JSON) and persists both to the substrate.
  //
  // The reference stem rides through route_artifacts (HTTP-served at
  // /api/artifacts/:id/download); the manifest rides through dtus
  // with body_json={type:'adaptive_music', region, intensity, manifest,
  // artifactId, mimeType, durationMs}. Frontend AdaptiveMusicBridge
  // queries DTUs by tag (adaptive_music + region:<name>) on world-
  // region transitions and swaps stems live.
  //
  // Future enhancement: a draft_version_id column on dtus lets users
  // iterate without publishing. v1 ships as full-publish-each-time.
  registerLensAction("studio", "publish-as-adaptive-music", async (ctx, _a, params = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "db unavailable" };
    const userId = studioActor(ctx);
    if (!userId || userId === "anon") {
      return { ok: false, error: "authentication required to publish adaptive music" };
    }
    const region = String(params.soundscapeRegion || "").toLowerCase();
    if (!ADAPTIVE_REGIONS.has(region)) {
      return { ok: false, error: `soundscapeRegion must be one of: ${[...ADAPTIVE_REGIONS].join(", ")}` };
    }
    const intensity = String(params.intensity || "ambient").toLowerCase();
    if (!ADAPTIVE_INTENSITIES.has(intensity)) {
      return { ok: false, error: `intensity must be one of: ${[...ADAPTIVE_INTENSITIES].join(", ")}` };
    }
    const projectId = params.projectId ? String(params.projectId).slice(0, 64) : null;
    const title = String(params.title || "Adaptive music").slice(0, 200);
    const durationMs = Math.max(0, Math.round(Number(params.durationMs) || 0));
    const moodTags = Array.isArray(params.moodTags)
      ? params.moodTags.filter((m) => typeof m === "string").map((m) => m.toLowerCase().slice(0, 40)).slice(0, 6)
      : [];

    const decoded = decodeStudioAudioDataUrl(params.referenceStemDataUrl);
    if (!decoded) {
      return {
        ok: false,
        error: `referenceStemDataUrl must be a base64 data: URL (audio/wav, mpeg, ogg, or flac, ≤${STUDIO_AUDIO_MAX_BYTES / (1024 * 1024)} MB)`,
      };
    }
    if (!params.manifest || typeof params.manifest !== "object") {
      return { ok: false, error: "manifest required (project tracks/clips/fx JSON)" };
    }

    ensureRouteArtifactsTableStudio(db);

    const dtuId = `dtu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const artifactId = crypto.randomUUID();
    const fileName = `${region}-${intensity}-${dtuId}.${decoded.ext}`;
    const inline = decoded.buf.length <= 1024 * 1024;
    const contentB64 = inline ? decoded.buf.toString("base64") : null;
    let storagePath = null;
    if (!inline) {
      const dir = path.join(STUDIO_LENS_ROOT, region, intensity);
      try {
        // Async fs — a ≤20 MB audio write must not block the event loop.
        await fsp.mkdir(dir, { recursive: true });
        storagePath = path.join(dir, fileName);
        await fsp.writeFile(storagePath, decoded.buf);
      } catch (err) {
        return { ok: false, error: `failed to write reference stem: ${err?.message || err}` };
      }
    }

    const tagsArr = [
      "adaptive_music",
      `region:${region}`,
      `intensity:${intensity}`,
      `creator:${userId}`,
    ];
    if (projectId) tagsArr.push(`project:${projectId}`);
    for (const mood of moodTags) tagsArr.push(`mood:${mood}`);

    try {
      db.prepare(`
        INSERT INTO route_artifacts (
          artifact_id, dtu_id, name, mime_type, size_bytes,
          storage_mode, content_b64, storage_path, created_by,
          description, tags, visibility
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        artifactId, dtuId, fileName, decoded.mimeType, decoded.buf.length,
        inline ? "inline" : "disk",
        contentB64, storagePath, userId,
        `Studio adaptive music — ${region}/${intensity}`,
        JSON.stringify(tagsArr),
        "public",
      );

      db.prepare(`
        INSERT INTO dtus (
          id, owner_user_id, title, body_json, tags_json, visibility, tier
        ) VALUES (?, ?, ?, ?, ?, ?, 'regular')
      `).run(
        dtuId, userId, title,
        JSON.stringify({
          type: "adaptive_music",
          region,
          intensity,
          manifest: params.manifest,
          artifactId,
          mimeType: decoded.mimeType,
          durationMs,
          moodTags,
          projectId,
        }),
        JSON.stringify(tagsArr),
        "public",
      );
    } catch (err) {
      if (storagePath) {
        await fsp.unlink(storagePath).catch(() => { /* idempotent */ });
      }
      return { ok: false, error: `failed to register adaptive-music DTU: ${err?.message || err}` };
    }

    return {
      ok: true,
      result: {
        dtuId,
        artifactId,
        region,
        intensity,
        durationMs,
        moodTags,
        mimeType: decoded.mimeType,
        sizeBytes: decoded.buf.length,
        downloadUrl: `/api/artifacts/${artifactId}/download`,
      },
    };
  });

  // Discovery — list published adaptive-music DTUs for a region/intensity.
  // Frontend AdaptiveMusicBridge polls this on world-region transitions.
  registerLensAction("studio", "list-adaptive-music", (ctx, _a, params = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "db unavailable" };
    const wantRegion = params.region
      ? String(params.region).toLowerCase()
      : null;
    if (wantRegion && !ADAPTIVE_REGIONS.has(wantRegion)) {
      return { ok: false, error: `region must be one of: ${[...ADAPTIVE_REGIONS].join(", ")}` };
    }
    const wantIntensity = params.intensity
      ? String(params.intensity).toLowerCase()
      : null;
    if (wantIntensity && !ADAPTIVE_INTENSITIES.has(wantIntensity)) {
      return { ok: false, error: `intensity must be one of: ${[...ADAPTIVE_INTENSITIES].join(", ")}` };
    }

    const rows = db.prepare(`
      SELECT id, owner_user_id, title, body_json, tags_json, created_at
      FROM dtus
      WHERE tags_json LIKE '%adaptive_music%'
        AND visibility IN ('public', 'internal', 'marketplace')
      ORDER BY created_at DESC
      LIMIT 200
    `).all();

    const tracks = [];
    for (const row of rows) {
      let tags = [], body = {};
      try { tags = JSON.parse(row.tags_json || "[]"); } catch { continue; }
      try { body = JSON.parse(row.body_json || "{}"); } catch { continue; }
      if (!Array.isArray(tags) || !tags.includes("adaptive_music")) continue;
      if (body?.type !== "adaptive_music") continue;
      const regionTag = tags.find((t) => typeof t === "string" && t.startsWith("region:"));
      const regionName = regionTag ? regionTag.slice(7) : null;
      if (!regionName || !ADAPTIVE_REGIONS.has(regionName)) continue;
      if (wantRegion && regionName !== wantRegion) continue;
      const intensityTag = tags.find((t) => typeof t === "string" && t.startsWith("intensity:"));
      const intensityName = intensityTag ? intensityTag.slice(10) : null;
      if (wantIntensity && intensityName !== wantIntensity) continue;
      tracks.push({
        dtuId: row.id,
        title: row.title,
        ownerUserId: row.owner_user_id,
        region: regionName,
        intensity: intensityName,
        durationMs: typeof body?.durationMs === "number" ? body.durationMs : null,
        artifactId: body?.artifactId ?? null,
        mimeType: body?.mimeType ?? null,
        moodTags: Array.isArray(body?.moodTags) ? body.moodTags : [],
        downloadUrl: body?.artifactId ? `/api/artifacts/${body.artifactId}/download` : null,
        manifestSummary: body?.manifest
          ? { trackCount: Number(body.manifest?.trackCount) || 0 }
          : null,
        createdAt: row.created_at,
      });
    }
    return { ok: true, result: { tracks, count: tracks.length } };
  });
}
