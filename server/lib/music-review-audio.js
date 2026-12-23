import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import ffmpeg from "ffmpeg-static";
import { loadMediaIndex } from "./media-index-store.js";
import { retrieveArtifact } from "./artifact-store.js";

// Offline review only. Compare the first minute's loudness contour in
// 100 ms windows, allowing a short leading offset and changes in gain.
export function loudnessContour(bytes) {
  const pcm = execFileSync(ffmpeg, ["-v", "error", "-protocol_whitelist", "pipe",
    "-i", "pipe:0", "-t", "60", "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
  { input: bytes, timeout: 30000, maxBuffer: 1024 * 1024 });
  const values = [];
  for (let start = 0; start + 1600 <= pcm.length; start += 1600) {
    let energy = 0;
    for (let i = start; i < start + 1600; i += 2) energy += pcm.readInt16LE(i) ** 2;
    values.push(Math.log1p(energy));
  }
  return values;
}

export function contourSimilarity(a, b) {
  let best = null;
  for (let offset = -30; offset <= 30; offset++) {
    let x = 0, y = 0, xx = 0, yy = 0, xy = 0, n = 0;
    for (let i = Math.max(0, -offset); i < a.length && i + offset < b.length; i++) {
      const u = a[i], v = b[i + offset];
      x += u; y += v; xx += u * u; yy += v * v; xy += u * v; n++;
    }
    if (n < 100) continue;
    const vx = xx - x * x / n, vy = yy - y * y / n;
    if (vx < 0.01 || vy < 0.01) continue;
    const score = (xy - x * y / n) / Math.sqrt(vx * vy);
    best = Math.max(best ?? -1, Math.min(1, score));
  }
  return best;
}

export function compareRecordings(db, submission, reference) {
  function read(part) {
    const artifact = loadMediaIndex(db, part.id)?.storageRef?.artifactRef;
    const bytes = retrieveArtifact(part.id, artifact);
    if (!bytes || `sha256:${createHash("sha256").update(bytes).digest("hex")}` !== part.digest) {
      throw new Error(`Missing or changed recording: ${part.id}`);
    }
    return loudnessContour(bytes);
  }
  const tracks = manifest => manifest.parts.filter(p => p.kind === "recording");
  const references = tracks(reference).map(p => ({ ...p, contour: read(p) }));
  return tracks(submission).flatMap(p => {
    const contour = read(p);
    return references.map(ref => ({ track: p.id, reference: ref.id, exact: p.digest === ref.digest,
      correlation: contourSimilarity(contour, ref.contour) }));
  });
}
