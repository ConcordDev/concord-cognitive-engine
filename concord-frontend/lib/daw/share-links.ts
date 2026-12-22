/**
 * Public share links for library sounds (server: routes/studio-share.js).
 * The owner makes or stops a link; anyone with the link can listen and
 * download at /share/sound/<token> without an account.
 */

import { api } from '@/lib/api/client';

export interface SoundLink {
  token: string;
  dtuId: string;
  createdAt: string;
}

export interface SharedSound {
  title: string;
  mimeType: string;
  sizeBytes: number | null;
  durationSec: number | null;
  bpm: number | null;
  key: string | null;
  tags: string[];
  sharedAt: string;
  audioUrl: string;
  downloadUrl: string;
}

/** The public page for a link, on this site's origin. */
export function soundLinkUrl(token: string, origin: string = typeof window !== 'undefined' ? window.location.origin : ''): string {
  return `${origin}/share/sound/${encodeURIComponent(token)}`;
}

function serverMessage(e: unknown, fallback: string): string {
  const data = (e as { response?: { data?: { message?: string; error?: string } } })?.response?.data;
  if (data?.message) return data.message;
  if (data?.error === 'not_found') return 'That sound is not in your library.';
  return e instanceof Error && e.message ? e.message : fallback;
}

/** Make (or get back) the public link for one of your sounds. */
export async function createSoundLink(dtuId: string): Promise<SoundLink> {
  try {
    const r = await api.post('/api/studio/shares', { dtuId });
    const b = (r?.data || {}) as { ok?: boolean; token?: string; createdAt?: string };
    if (!b.ok || !b.token) throw new Error('Could not make a link');
    return { token: b.token, dtuId, createdAt: b.createdAt || new Date().toISOString() };
  } catch (e) {
    throw new Error(serverMessage(e, 'Could not make a link'));
  }
}

/** Your live links, keyed by sound id. Empty when signed out or the server is older. */
export async function listSoundLinks(): Promise<Map<string, SoundLink>> {
  try {
    const r = await api.get('/api/studio/shares');
    const links = ((r?.data || {}) as { links?: SoundLink[] }).links || [];
    return new Map(links.map((l) => [l.dtuId, l]));
  } catch {
    return new Map();
  }
}

/** Stop a link. Anyone who has it can no longer open it. */
export async function stopSoundLink(token: string): Promise<void> {
  try {
    await api.delete(`/api/studio/shares/${encodeURIComponent(token)}`);
  } catch (e) {
    throw new Error(serverMessage(e, 'Could not stop the link'));
  }
}

export type SharedSoundResult =
  | { ok: true; sound: SharedSound }
  | { ok: false; reason: 'gone' | 'missing' | 'network' };

/** Read a link as an anonymous visitor (plain fetch, no session). */
export async function fetchSharedSound(token: string, fetcher: typeof fetch = fetch): Promise<SharedSoundResult> {
  try {
    const r = await fetcher(`/api/studio/shared/${encodeURIComponent(token)}`, { credentials: 'omit' });
    if (r.status === 410) return { ok: false, reason: 'gone' };
    const j = (await r.json().catch(() => null)) as { ok?: boolean; sound?: SharedSound } | null;
    if (!r.ok || !j?.ok || !j.sound) return { ok: false, reason: 'missing' };
    return { ok: true, sound: j.sound };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/** "3:07" */
export function formatDuration(sec: number | null): string | null {
  if (!sec || !Number.isFinite(sec)) return null;
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "4.2 MB" */
export function formatSize(bytes: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes)) return null;
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
