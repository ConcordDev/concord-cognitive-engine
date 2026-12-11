/**
 * Getting rendered audio out of the studio: a download, one zip for a set of
 * stems, the phone's share sheet (Web Share API with files), and fetching a
 * sound from the user's library so it can be downloaded or shared again.
 */

import { zipSync, type Zippable } from 'fflate';
import type { LibraryItem } from './studio-api';

export interface NamedBlob {
  name: string;
  blob: Blob;
}

/** Save a blob as a file through a temporary link. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

/** Names inside a zip must be unique; a repeat gets " (2)", " (3)" before its extension. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const count = (seen.get(n) || 0) + 1;
    seen.set(n, count);
    if (count === 1) return n;
    const dot = n.lastIndexOf('.');
    return dot > 0 ? `${n.slice(0, dot)} (${count})${n.slice(dot)}` : `${n} (${count})`;
  });
}

/**
 * Put files in one zip. Audio is stored without compression: WAV barely
 * shrinks and FLAC and MP3 are already compressed, so deflate only costs time.
 */
export async function zipFiles(files: NamedBlob[]): Promise<Blob> {
  const names = uniqueNames(files.map((f) => f.name));
  const entries: Zippable = {};
  for (let i = 0; i < files.length; i++) entries[names[i]] = [await blobBytes(files[i].blob), { level: 0 }];
  const out = zipSync(entries);
  return new Blob([out as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

type ShareNavigator = Navigator & {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
};

function toFile(f: NamedBlob): File | null {
  if (typeof File === 'undefined') return null;
  return new File([f.blob], f.name, { type: f.blob.type || 'application/octet-stream' });
}

/** True when this browser can hand these files to the system share sheet (phones, Safari, Edge). */
export function canShareFiles(files: NamedBlob[], nav: ShareNavigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined): boolean {
  if (!nav?.share || !nav.canShare) return false;
  const list = files.map(toFile);
  if (list.some((f) => !f)) return false;
  try {
    return nav.canShare({ files: list as File[] });
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported';

/** Open the share sheet with the files (send to phone, AirDrop, messages, a DAW app). */
export async function shareFiles(files: NamedBlob[], title: string, nav: ShareNavigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined): Promise<ShareOutcome> {
  if (!canShareFiles(files, nav) || !nav?.share) return 'unsupported';
  try {
    await nav.share({ files: files.map(toFile) as File[], title });
    return 'shared';
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
    throw e;
  }
}

const EXT_BY_TYPE: Record<string, string> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff', 'audio/midi': 'mid', 'audio/x-midi': 'mid',
};

/** The file name a library download should get: the server's name if it sent one, else title + extension. */
export function libraryFileName(title: string, contentType: string | null, disposition: string | null): string {
  const star = disposition?.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i);
  const plain = disposition?.match(/filename\s*=\s*"?([^";]+)"?/i);
  const raw = star?.[1] || plain?.[1];
  if (raw) {
    try {
      const n = decodeURIComponent(raw.trim().replace(/^"|"$/g, '')).replace(/[\\/]/g, '_');
      if (n) return n;
    } catch { /* fall through to the title */ }
  }
  const base = (title || 'Sound').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 80) || 'Sound';
  const ext = EXT_BY_TYPE[(contentType || '').split(';')[0].trim().toLowerCase()];
  return ext && !base.toLowerCase().endsWith(`.${ext}`) ? `${base}.${ext}` : base;
}

/** Fetch a library sound's file with the user's session, for download or sharing. */
export async function fetchLibraryFile(item: LibraryItem, fetcher: typeof fetch = fetch): Promise<NamedBlob> {
  if (!item.url) throw new Error(`"${item.title}" has no audio file attached yet.`);
  const r = await fetcher(item.url, { credentials: 'include' });
  if (!r.ok) throw new Error(r.status === 404 ? `"${item.title}" has no file on the server.` : `Could not fetch "${item.title}" (${r.status}).`);
  const blob = await r.blob();
  return { name: libraryFileName(item.title, r.headers.get('content-type') || blob.type, r.headers.get('content-disposition')), blob };
}
