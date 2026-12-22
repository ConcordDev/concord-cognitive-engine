// server/lib/studio-audio-store.js
//
// Where the studio keeps a project's audio on disk, and who may touch it.
// Shared by the chunked upload/download routes (routes/studio.js) and the
// stem splitter (lib/studio-stems.js) so both resolve the same files under
// the same ownership rule.
//
// Files: <DATA_DIR>/studio-audio/<sha256(owner)[:32]>/<projectId>/<assetId>.wav
// Access: the project must be in the caller's studio project roster, or in a
// collab session they joined (then the files live under the host's folder).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SAFE_ID = /^[A-Za-z0-9_-]{1,96}$/;
export const AUDIO_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB per file
export const AUDIO_USER_QUOTA = 20 * 1024 * 1024 * 1024; // 20 GB per user

// Checked once at load: whether this box keeps data on the /workspace volume.
const HAS_WORKSPACE_VOLUME = fs.existsSync("/workspace");

export function defaultAudioRoot() {
  return path.join(
    process.env.DATA_DIR || (HAS_WORKSPACE_VOLUME ? "/workspace/concord-data" : path.join(process.cwd(), "data")),
    "studio-audio",
  );
}

/** The user whose folder holds this project's audio, or null if the caller can't reach it. */
export function studioProjectOwner(userId, projectId, state = globalThis._concordSTATE?.studioLens) {
  if (!state || !userId) return null;
  if (state.projects?.get(userId)?.has(projectId)) return userId;
  const session = state.collab?.get?.(projectId);
  if (session && Array.isArray(session.collaborators) && session.collaborators.some((c) => c.userId === userId)) {
    if (state.projects?.get(session.hostUserId)?.has(projectId)) return session.hostUserId;
  }
  return null;
}

export function createAudioStore(root = defaultAudioRoot()) {
  const resolvedRoot = path.resolve(root);
  /** Resolve a path under the audio root; throws if it would escape it. */
  function under(...parts) {
    const p = path.resolve(resolvedRoot, ...parts);
    if (!p.startsWith(resolvedRoot + path.sep)) throw new Error("path outside audio root");
    return p;
  }
  function ownerHash(ownerId) {
    return crypto.createHash("sha256").update(String(ownerId)).digest("hex").slice(0, 32);
  }
  function userDir(ownerId) { return under(ownerHash(ownerId)); }
  function projectDir(ownerId, projectId) { return under(ownerHash(ownerId), projectId); }
  function assetPath(ownerId, projectId, assetId) { return under(ownerHash(ownerId), projectId, `${assetId}.wav`); }
  return { root: resolvedRoot, under, userDir, projectDir, assetPath };
}

/** Total bytes under a folder. Async so a big audio folder never blocks the server. */
export async function dirBytes(dir) {
  let total = 0;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; /* missing */ }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += await dirBytes(p);
    else { try { total += (await fs.promises.stat(p)).size; } catch { /* gone */ } }
  }
  return total;
}

/**
 * Read a WAV header without loading the samples. Returns
 * { format: "pcm"|"float", channels, sampleRate, bitsPerSample, frames, duration }
 * or null when the file isn't a WAV this reader understands.
 */
export function readWavInfo(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(12);
    if (fs.readSync(fd, head, 0, 12, 0) < 12) return null;
    if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") return null;
    let pos = 12;
    let fmt = null;
    const ch = Buffer.alloc(8);
    while (pos + 8 <= size) {
      fs.readSync(fd, ch, 0, 8, pos);
      const id = ch.toString("ascii", 0, 4);
      const len = ch.readUInt32LE(4);
      if (id === "fmt ") {
        const body = Buffer.alloc(Math.min(len, 40));
        fs.readSync(fd, body, 0, body.length, pos + 8);
        let tag = body.readUInt16LE(0);
        if (tag === 0xfffe && body.length >= 26) tag = body.readUInt16LE(24);
        fmt = { tag, channels: body.readUInt16LE(2), sampleRate: body.readUInt32LE(4), bitsPerSample: body.readUInt16LE(14) };
      } else if (id === "data" && fmt) {
        const dataLen = Math.min(len, size - pos - 8);
        const frameBytes = fmt.channels * (fmt.bitsPerSample / 8);
        if (!frameBytes || !fmt.sampleRate) return null;
        const frames = Math.floor(dataLen / frameBytes);
        return {
          format: fmt.tag === 3 ? "float" : fmt.tag === 1 ? "pcm" : `tag${fmt.tag}`,
          channels: fmt.channels,
          sampleRate: fmt.sampleRate,
          bitsPerSample: fmt.bitsPerSample,
          frames,
          duration: frames / fmt.sampleRate,
        };
      }
      pos += 8 + len + (len & 1);
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}
