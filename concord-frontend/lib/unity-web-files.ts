/**
 * Where the committed Unity WebGL player actually lives on disk.
 *
 * Next `output: 'standalone'` does not bundle `public/`. launchd on this Mac
 * runs `.next/standalone/server.js` with cwd = that folder. A partial copy
 * once left only `export-index.html` — HTML 200, wasm/loader 500 through the
 * App Router, world lens reads as "Unity WebGL missing".
 *
 * Walk cwd + known repo-relative fallbacks so both the index route and the
 * Build catch-all find the same tree git already has.
 */
import fs from 'node:fs';
import path from 'node:path';

export const UNITY_WEB_MARKERS = [
  path.join('Build', 'concordia.loader.js'),
  path.join('Build', 'concordia.wasm.unityweb'),
  'export-index.html',
] as const;

function hasPlayer(root: string): boolean {
  return UNITY_WEB_MARKERS.some((rel) => fs.existsSync(path.join(root, rel)));
}

export function unityWebRootCandidates(
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  // P0-02: UNITY_BUILD_DIR is the stable build dir — when set (non-blank)
  // it is tried first, so a rebuild re-links one known place instead of
  // whichever copy the cwd walk finds. Unset/blank = legacy list unchanged.
  const stable = (env.UNITY_BUILD_DIR || '').trim();
  return [
    ...(stable ? [path.resolve(cwd, stable)] : []),
    path.join(cwd, 'public', 'unity-client'),
    path.join(cwd, '.unity-web-staging'),
    // standalone cwd = concord-frontend/.next/standalone → ../../public
    path.join(cwd, '..', '..', 'public', 'unity-client'),
    path.join(cwd, 'concord-frontend', 'public', 'unity-client'),
  ];
}

export function resolveUnityWebRoot(cwd = process.cwd()): string | null {
  for (const candidate of unityWebRootCandidates(cwd)) {
    try {
      if (hasPlayer(candidate)) return candidate;
    } catch {
      /* skip unreadable */
    }
  }
  return null;
}

export function resolveUnityIndexFile(cwd = process.cwd()): string | null {
  const staged = [
    path.join(cwd, '.unity-web-staging', 'index.html'),
    path.join(cwd, '..', '..', '.unity-web-staging', 'index.html'),
  ];
  for (const p of staged) {
    if (fs.existsSync(p)) return p;
  }
  const root = resolveUnityWebRoot(cwd);
  if (!root) return null;
  const committed = path.join(root, 'export-index.html');
  if (fs.existsSync(committed)) return committed;
  const index = path.join(root, 'index.html');
  if (fs.existsSync(index)) return index;
  return null;
}

const MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
};

export function unityAssetContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.wasm.unityweb')) return 'application/wasm';
  if (lower.endsWith('.js.unityweb')) return 'application/javascript';
  if (lower.endsWith('.data.unityweb')) return 'application/octet-stream';
  if (lower.endsWith('.unityweb')) return 'application/octet-stream';
  const ext = path.extname(lower);
  return MIME[ext] || 'application/octet-stream';
}

export function unityAssetIsGzipped(filename: string): boolean {
  return filename.toLowerCase().endsWith('.unityweb');
}

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

/** True when `body` is a Git LFS pointer, not the exported player bytes. */
export function unityPayloadIsLfsPointer(body: Uint8Array): boolean {
  const n = Math.min(body.length, LFS_POINTER_PREFIX.length);
  let head = '';
  for (let i = 0; i < n; i++) head += String.fromCharCode(body[i]);
  return head === LFS_POINTER_PREFIX;
}

/** Gzip magic. Real `*.unityweb` exports are gzip; an LFS pointer is not. */
export function unityPayloadIsGzip(body: Uint8Array): boolean {
  return body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b;
}

/**
 * The compression a `*.unityweb` payload actually carries (PF-10).
 *
 * Unity exports `.unityweb` in exactly two compressed formats, gzip and
 * Brotli, and the serving layer must name the payload's own format in
 * Content-Encoding: a Brotli payload served with no encoding (the pre-PF-10
 * route only recognised gzip) hands raw Brotli bytes to the wasm loader and
 * the canvas stays black. Brotli has no magic bytes, so it is identified by
 * elimination: not gzip, not an LFS pointer, and not plain text — an
 * uncompressed export is ordinary JS/text and needs no Content-Encoding.
 */
export function unityPayloadCompression(body: Uint8Array): 'gzip' | 'brotli' | null {
  if (body.length < 4) return null;
  if (unityPayloadIsLfsPointer(body)) return null;
  if (unityPayloadIsGzip(body)) return 'gzip';
  const head = body.subarray(0, 64);
  let printable = 0;
  for (const b of head) {
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) printable++;
  }
  if (printable / head.length > 0.9) return null;
  return 'brotli';
}

/** Reject path traversal. Relative POSIX path inside the player root, or null. */
export function safeUnityRelativePath(rel: string): string | null {
  const cleaned = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) return null;
  if (cleaned.split('/').some((p) => p === '' || p === '.')) return null;
  return cleaned;
}
