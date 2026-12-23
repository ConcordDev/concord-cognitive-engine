// Concord Local Tier 0.5 — minimal stored (uncompressed) ZIP encoder.
//
// Exporting changed files from an imported-copy workspace needs a zip
// with no new dependency: stored entries (method 0), CRC32, local file
// headers + central directory + end-of-central-directory record, UTF-8
// filename flag. That is the whole format surface here — no deflate,
// no zip64, no encryption, no comments. Anything the format subset
// cannot represent (huge files, >65535 entries, unsafe paths) is a
// thrown refusal, never a silently corrupt archive.

import { isNonPortableSegment, neverListedWhy } from "./paths";

export interface ZipEntryInput {
  /** Archive-relative POSIX path, e.g. "src/app.ts". */
  path: string;
  content: string | Uint8Array;
  /** Entry timestamp; defaults to now. DOS time (2s resolution, 1980+). */
  modified?: Date;
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Standard ZIP CRC-32 (IEEE, reflected). crc32("123456789") = 0xCBF43926. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const date =
    ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time =
    (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { time, date };
}

/**
 * Vet an archive path. Export paths come from the imported workspace
 * (already containment-checked), but the encoder refuses on its own
 * too: a zip entry must never be absolute or climb out on extraction
 * (zip-slip), and backslashes are refused rather than normalized so
 * the archive means the same thing on every extractor.
 */
export function checkZipPath(path: unknown): string {
  if (typeof path !== "string" || path.length === 0) {
    throw new Error("zip entry path must be a non-empty string");
  }
  if (path.includes("\0") || path.includes("\\")) {
    throw new Error(`zip entry path is not portable: ${JSON.stringify(path)}`);
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    throw new Error(`zip entry path must be relative: ${path}`);
  }
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`zip entry path has an unsafe segment: ${path}`);
  }
  if (segments.some(isNonPortableSegment)) {
    throw new Error(`zip entry path is not portable across extractors: ${path}`);
  }
  if (neverListedWhy(path)) {
    throw new Error(`zip entry path is never-listed and must not be exported: ${path}`);
  }
  return path;
}

const LOCAL_HEADER_SIG = 0x04034b50;
const CENTRAL_HEADER_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const VERSION_NEEDED = 20;
const UTF8_FLAG = 0x0800;
const METHOD_STORED = 0;

/** Build a stored-method zip archive. Throws on anything unrepresentable. */
export function createStoredZip(entries: ZipEntryInput[]): Uint8Array {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("zip needs at least one entry");
  }
  if (entries.length > 0xffff) {
    throw new Error(`zip entry count ${entries.length} exceeds the non-zip64 limit`);
  }
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const prepared = entries.map((entry) => {
    const path = checkZipPath(entry.path);
    // Duplicate detection folds case and unicode normalization:
    // Readme.md/README.md and NFC/NFD spellings are one file on
    // case-insensitive / normalization-insensitive extractors.
    const dupKey = path.normalize("NFC").toLowerCase();
    if (seen.has(dupKey)) throw new Error(`duplicate zip entry path: ${path}`);
    seen.add(dupKey);
    const data =
      typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    // ArrayBuffer.isView, not instanceof: TextEncoder bytes can come
    // from another realm (jsdom/iframe) where instanceof fails.
    if (!ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1) {
      throw new Error(`zip entry ${path} content must be text or bytes`);
    }
    if (data.byteLength > 0xffffffff) {
      throw new Error(`zip entry ${path} is too large for a non-zip64 archive`);
    }
    const nameBytes = encoder.encode(path);
    if (nameBytes.byteLength > 0xffff) {
      throw new Error(`zip entry name too long for a non-zip64 archive: ${path.slice(0, 80)}…`);
    }
    return {
      path,
      nameBytes,
      data,
      crc: crc32(data),
      ...dosDateTime(entry.modified ?? new Date()),
    };
  });

  let localSize = 0;
  for (const p of prepared) localSize += 30 + p.nameBytes.byteLength + p.data.byteLength;
  let centralSize = 0;
  for (const p of prepared) centralSize += 46 + p.nameBytes.byteLength;
  const total = localSize + centralSize + 22;
  if (total > 0xffffffff) throw new Error("zip archive too large for non-zip64");

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  const localOffsets: number[] = [];

  for (const p of prepared) {
    localOffsets.push(offset);
    view.setUint32(offset, LOCAL_HEADER_SIG, true);
    view.setUint16(offset + 4, VERSION_NEEDED, true);
    view.setUint16(offset + 6, UTF8_FLAG, true);
    view.setUint16(offset + 8, METHOD_STORED, true);
    view.setUint16(offset + 10, p.time, true);
    view.setUint16(offset + 12, p.date, true);
    view.setUint32(offset + 14, p.crc, true);
    view.setUint32(offset + 18, p.data.byteLength, true); // compressed = stored
    view.setUint32(offset + 22, p.data.byteLength, true); // uncompressed
    view.setUint16(offset + 26, p.nameBytes.byteLength, true);
    view.setUint16(offset + 28, 0, true); // extra field length
    offset += 30;
    out.set(p.nameBytes, offset);
    offset += p.nameBytes.byteLength;
    out.set(p.data, offset);
    offset += p.data.byteLength;
  }

  const centralStart = offset;
  prepared.forEach((p, i) => {
    view.setUint32(offset, CENTRAL_HEADER_SIG, true);
    view.setUint16(offset + 4, VERSION_NEEDED, true); // version made by
    view.setUint16(offset + 6, VERSION_NEEDED, true); // version needed
    view.setUint16(offset + 8, UTF8_FLAG, true);
    view.setUint16(offset + 10, METHOD_STORED, true);
    view.setUint16(offset + 12, p.time, true);
    view.setUint16(offset + 14, p.date, true);
    view.setUint32(offset + 16, p.crc, true);
    view.setUint32(offset + 20, p.data.byteLength, true);
    view.setUint32(offset + 24, p.data.byteLength, true);
    view.setUint16(offset + 28, p.nameBytes.byteLength, true);
    // extra/comment/disk/internal attrs: all zero (offset+30..+41)
    view.setUint32(offset + 42, localOffsets[i], true);
    offset += 46;
    out.set(p.nameBytes, offset);
    offset += p.nameBytes.byteLength;
  });

  view.setUint32(offset, END_SIG, true);
  view.setUint16(offset + 8, prepared.length, true); // entries on this disk
  view.setUint16(offset + 10, prepared.length, true); // entries total
  view.setUint32(offset + 12, centralSize, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true); // comment length
  offset += 22;

  if (offset !== total) throw new Error("zip encoder size mismatch (internal)");
  return out;
}
