// server/lib/autonomy/creative.js
//
// What the art and music jobs share: something of Concord's to start from, a
// check that an idea is new, and one way to keep a finished piece.

import { storeArtifact } from "../artifact-store.js";
import { createMediaDTU } from "../media-dtu.js";
import { mediaDatabase, persistMediaIndex } from "../media-index-store.js";

/** The account the pieces belong to. Not a person's, and it can't sign in. */
export const RESIDENT = "concord-resident";

/**
 * A few things everybody may already read. Only public, global records: the
 * idea is published and may go to an outside image service.
 */
export function publicSources(db, count = 4, rand = Math.random) {
  const max = db.prepare("SELECT MAX(rowid) AS m FROM dtu_store").get()?.m || 0;
  const near = db.prepare(`SELECT rowid AS rid, id, title, json_extract(data, '$.human.summary') AS summary FROM dtu_store
    WHERE rowid BETWEEN ? AND ? AND visibility = 'public' AND scope = 'global' AND length(title) > 10 AND json_valid(data)
      AND length(json_extract(data, '$.human.summary')) > 40 LIMIT 1`);
  const found = new Map();
  for (let i = 0; i < count * 8 && found.size < count; i++) {
    const at = 1 + Math.floor(rand() * max), row = near.get(at, at + 500);
    if (row) found.set(row.id, { id: row.id, title: row.title.slice(0, 160), summary: row.summary.slice(0, 400) });
  }
  return [...found.values()];
}

export function parseJson(text) {
  const s = String(text || ""), a = s.indexOf("{"), b = s.lastIndexOf("}");
  try { return a < 0 || b < a ? null : JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

const words = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);

/** Share of the smaller text's words found in the other, 0 to 1. */
export function overlap(a, b) {
  const x = words(a), y = words(b), small = x.size < y.size ? x : y, large = small === x ? y : x;
  return small.size ? [...small].filter((w) => large.has(w)).length / small.size : 0;
}

/**
 * Save the file, its public media record and its catalogue row. The catalogue
 * row is a draft with no price: nothing here is for sale.
 */
export async function keepPiece({ db, STATE, type, mediaType, title, description, buffer, mimeType, filename, tags, genre = null, width = null, height = null, duration = null, provenance }) {
  const file = await storeArtifact(`autonomy-${type}-${Date.now()}`, buffer, mimeType, filename);
  const made = createMediaDTU(STATE, {
    authorId: RESIDENT, title, description, mediaType, mimeType, tags, duration,
    fileSize: buffer.length, originalFilename: filename, privacy: "public", artifactRef: file,
    ...(width && height ? { resolution: { width, height } } : {}),
  });
  if (!made.ok) throw new Error(made.error);
  const media = made.mediaDTU;
  media.origin = { kind: "generated", format: "media", recordedAt: media.createdAt };
  media.provenance = provenance;
  const store = mediaDatabase(STATE);
  if (store) persistMediaIndex(store, media);
  const artifactId = `ca_${media.id}`;
  db.prepare(`INSERT INTO creative_artifacts (id, dtu_id, creator_id, type, title, description, tags_json, genre, duration_seconds, width, height,
      file_path, file_size, file_hash, license_json, marketplace_status, price, dedup_verified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, 0)`)
    .run(artifactId, media.id, RESIDENT, type, title, description, JSON.stringify(tags), genre, duration == null ? null : Math.round(duration), width, height,
      file.diskPath, buffer.length, file.hash, JSON.stringify({ provenance }));
  return { mediaId: media.id, artifactId, fileHash: file.hash, url: `/api/media/${media.id}/stream` };
}
