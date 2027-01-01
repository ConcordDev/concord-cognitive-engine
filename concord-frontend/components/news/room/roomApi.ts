/**
 * Typed client for the Situation Room (news.situation in
 * server/domains/news-situation.js) and the reader macros in news.js.
 * Shapes list only fields the server returns.
 */

import { lensRun } from '@/lib/api/client';

export type Envelope<T> = { ok: true; result: T } | { ok: false; error: string; message: string };

export async function news<T>(action: string, input: Record<string, unknown> = {}): Promise<Envelope<T>> {
  try {
    const r = await lensRun<T>('news', action, input);
    const d = r.data;
    if (!d?.ok) {
      const error = String(d?.error || 'failed');
      return { ok: false, error, message: d?.message || error.replace(/_/g, ' ') };
    }
    return { ok: true, result: (d.result ?? ({} as T)) as T };
  } catch (e) {
    return { ok: false, error: 'network', message: (e as Error)?.message || 'The request did not reach the server.' };
  }
}

export const CATEGORIES = ['top', 'world', 'politics', 'business', 'science', 'health', 'tech', 'sports', 'entertainment'] as const;
export type Category = (typeof CATEGORIES)[number];
export const DEFAULT_CATEGORIES: Category[] = ['top', 'world', 'business', 'politics', 'science', 'health', 'tech'];

export interface Place { key: string; terms: string[] }
export interface Story {
  id: string;
  kind: 'live' | 'library';
  title: string;
  url: string | null;
  source: string;
  category: string;
  at: string;
  places: Place[];
  basis: 'mentioned' | 'outlet' | null;
  outletCountry: string | null;
  clusterId: string;
  coverage: number;
  /** Short text for the story detail: the Concord/library summary when the
   *  system holds one, else the feed's own snippet (null when neither exists —
   *  never an invented summary). Optional so older cached responses and
   *  existing fixtures without the fields still typecheck. */
  summary?: string | null;
  snippet?: string | null;
}
export interface Region { key: string; count: number; mentioned: number; outlet: number; sources: number; last3h: number; latest: string | null; categories: Record<string, number> }
export interface Arc { a: string; b: string; count: number }
export interface Bucket { at: string; count: number; placed: number }
export interface Situation {
  window: { hours: number; from: string; to: string };
  feed: { status: 'fresh' | 'stale' | 'unavailable'; reasons: string[]; retryAt?: string | null; fetchedAt: string | number | null; categories: Record<string, { status: string; reason: string | null; retryAt?: string }>; sources: { id: string; name: string; status: string }[] };
  stories: Story[];
  regions: Region[];
  arcs: Arc[];
  timeline: Bucket[];
  counts: { stories: number; placed: number; mentioned: number; outlet: number; unplaced: number; undated: number; live: number; library: number };
}

export function fetchSituation(hours: number, categories: Category[]) {
  return news<Situation>('situation', { hours, categories });
}

/** Library article (news.js articleView). */
export interface LibArticle { id: string; title: string; source: string; topic: string; summary: string | null; url: string | null; publishedAt: string; saved?: boolean; read?: boolean }

export function since(iso: string | number | null | undefined, now = Date.now()): string {
  if (iso == null || iso === '') return '';
  // Some feeds report epoch milliseconds (or seconds) instead of an ISO string.
  let t = typeof iso === 'number' ? iso : /^\d+$/.test(iso) ? Number(iso) : Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  if (t < 1e12) t *= 1000;
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function utcClock(d = new Date()): string {
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

/** The member's own clock time ("3:14 PM" or "15:14", by their locale). */
export function localClock(d: Date | string | number = new Date()): string {
  const t = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** A story's time in the member's own zone, e.g. "Dec 26, 3:14 PM". */
export function localStamp(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Heat level 0..5 for a count, on a log scale against the busiest region. */
export function heatOf(count: number, max: number): number {
  if (!count || !max) return 0;
  if (max <= 1) return 3;
  return Math.max(1, Math.min(5, Math.ceil((Math.log(count + 1) / Math.log(max + 1)) * 5)));
}

/** Plain-language reason a story sits where it does on the map. */
export function basisLine(s: Story, placeName: (k: string) => string): string {
  if (s.basis === 'mentioned') {
    const terms = s.places.flatMap((p) => p.terms).slice(0, 4);
    return `Placed because the story names ${terms.map((t) => `“${t}”`).join(', ')}.`;
  }
  if (s.basis === 'outlet') return `Placed by where the outlet is based (${s.outletCountry || placeName(s.places[0]?.key || '')}). The story itself names no place.`;
  return 'Not on the map: the story names no place and its outlet country is unknown.';
}

export const FEED_REASON: Record<string, string> = {
  warming: 'The feed is warming up; the first pull is still on its way.',
  upstream_backoff: 'The news sources are rate-limiting us; showing what was last pulled.',
  budget_exhausted: 'News is paused: we used up our news source\'s request limit.',
};

/** Why the feed is not fully live, in words: codes such as "upstream_error: fetch failed" never reach the reader. */
export function reasonWords(reasons: string[]): string {
  const out = reasons.map((r) => FEED_REASON[String(r).split(':')[0].trim()] || 'A news source could not be reached.');
  return [...new Set(out)].join(' ');
}

/** The feed line when nothing live came back, with when it resets if known. */
export function unavailableLine(reasons: string[], retryAt?: string | null): string {
  const first = reasons[0];
  const why = FEED_REASON[first] || (reasons.length ? 'the news sources cannot be reached from this server.' : 'no source answered.');
  if (first === 'budget_exhausted') {
    const when = retryAt ? localClock(retryAt) : '';
    return `${why}${when ? ` It resets at ${when}.` : ''} Showing the library.`;
  }
  return `Live feed unreachable — ${why} Showing the library.`;
}
