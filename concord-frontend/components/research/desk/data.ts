/** Research: the shapes the server sends and the one way to ask for them. */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { lensCall, type LensEnvelope } from '@/lib/lens-kit/api';

export interface SourceCheck { state: 'verified' | 'mismatch' | 'not_found' | 'unchecked'; at: string; by?: string; title?: string; url?: string; reason?: string }
export interface Source {
  id: string; title: string; authors: string | null; year: number | null; type: string; journal: string | null;
  volume?: string | null; issue?: string | null; pages?: string | null; doi: string | null; url?: string | null;
  arxivId?: string; abstract: string | null; tags: string[]; status: ReadStatus; citationCount?: number | null; check?: SourceCheck; retracted?: boolean;
}
export type ReadStatus = 'to_read' | 'reading' | 'read';
export const STATUS_LABEL: Record<ReadStatus, string> = { to_read: 'To read', reading: 'Reading', read: 'Read' };
export interface Highlight {
  id: string; referenceId: string; page: number | null; quote: string | null; text: string | null; color: string;
  anchor?: { page: number | null; startOffset: number | null; endOffset: number | null } | null;
}
export interface Collection { id: string; name: string; referenceIds: string[]; referenceCount: number }
export interface TagCount { tag: string; count: number }
export interface Note { id: string; title: string; body: string; tags: string[]; createdAt: string; updatedAt: string; preview?: string }
export interface Work {
  id: string | null; title: string; authors: string[]; year: number | null; venue: string | null; doi: string | null;
  citationCount: number | null; openAccessUrl: string | null; url: string | null; abstract: string | null; source: string;
  type?: string | null; libraryId?: string | null;
}
export interface SearchPage {
  query: string; source: SearchSource; sourceName: string; page: number; total: number | null; ignored: string[];
  note: string | null; hasMore: boolean; results: Work[];
}
export type SearchSource = 'openalex' | 'crossref' | 'arxiv';

export const call = <T,>(action: string, input: Record<string, unknown> = {}): Promise<LensEnvelope<T>> => lensCall<T>('research', action, input);

/** Ask and throw the server's own words on a refusal, so react-query holds one error shape. */
async function ask<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await call<T>(action, input);
  if (!r.ok || r.result === undefined) throw new Error(r.error || 'The server sent nothing back.');
  return r.result;
}

export const keys = {
  sources: ['research', 'sources'] as const,
  collections: ['research', 'collections'] as const,
  highlights: ['research', 'highlights'] as const,
  notes: ['research', 'notes'] as const,
};
export const useSources = () => useQuery({ queryKey: keys.sources, queryFn: () => ask<{ references: Source[] }>('reference-list'), select: (d) => d.references });
export const useCollections = () => useQuery({ queryKey: keys.collections, queryFn: () => ask<{ collections: Collection[] }>('collection-list'), select: (d) => d.collections });
export const useHighlights = () => useQuery({ queryKey: keys.highlights, queryFn: () => ask<{ annotations: Highlight[] }>('annotation-list'), select: (d) => d.annotations });
export const useNotes = () => useQuery({ queryKey: keys.notes, queryFn: () => ask<{ notes: Note[] }>('notes-list'), select: (d) => d.notes });

/** Put one source in the cached library, replacing any copy with the same id. */
export function putSource(qc: QueryClient, source: Source, replaces = source.id) {
  qc.setQueryData<{ references: Source[] }>(keys.sources, (d) => {
    const rest = (d?.references || []).filter((r) => r.id !== source.id && r.id !== replaces);
    return { ...d, references: [source, ...rest] };
  });
}
export function dropSource(qc: QueryClient, id: string) {
  qc.setQueryData<{ references: Source[] }>(keys.sources, (d) => ({ ...d, references: (d?.references || []).filter((r) => r.id !== id) }));
}

/** Ask the server to look the source up. The tick only ever comes from its answer. */
export async function checkSource(qc: QueryClient, id: string): Promise<string | null> {
  const r = await call<{ reference: Source }>('reference-verify', { id });
  if (!r.ok || !r.result) return r.error || 'The check did not finish.';
  putSource(qc, r.result.reference);
  return null;
}

/** "Vaswani, Shazeer et al." from a list or a joined string. */
export function shortAuthors(authors: string[] | string | null | undefined, max = 2): string {
  // "Vaswani, Ashish; Shazeer, Noam" is split at the semicolons. With none, commas
  // part whole names ("Ada Byron, Bo Li"), or a single "Family, Given".
  const joined = Array.isArray(authors) ? '' : authors || '';
  const commas = joined.split(',').map((x) => x.trim());
  const all = Array.isArray(authors) ? authors : joined.includes(';') ? joined.split(';') : commas.every((x) => /\s/.test(x)) ? commas : [joined];
  const names = all.map((a) => a.trim()).filter(Boolean);
  const family = (n: string) => (n.includes(',') ? n.split(',')[0] : n.split(/\s+/).slice(-1)[0]);
  if (names.length === 0) return 'Unknown author';
  if (names.length === 1) return names[0];
  return names.slice(0, max).map(family).join(', ') + (names.length > max ? ' et al.' : '');
}

/** A DOI, an arXiv number, or a link to either. Anything else is a search. */
export const looksLikeIdentifier = (v: string) =>
  /^(?:doi:\s*)?10\.\d{4,9}\/\S+$|^https?:\/\/(?:dx\.)?doi\.org\/10\.|^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|^(?:arxiv:)?\d{4}\.\d{4,5}(?:v\d+)?$/i.test(v.trim());

/** The lookup answers with codes; these are the words for them. */
export const lookupError = (code: string | undefined) =>
  code?.startsWith('resolve failed') ? 'The paper databases aren’t answering right now. Try again in a minute.'
    : code === 'not_found' ? 'No paper was found for that DOI or link. Check it for a typing mistake.'
      : code === 'unsupported_identifier' ? 'That isn’t a DOI or an arXiv link.' : code || 'That paper wasn’t found.';

/** Copy words with their italics, so Word and Docs keep them. Plain text where the browser can't. */
export async function copyRich(text: string, html?: string) {
  if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]); return; } catch { /* plain text below */ }
  }
  await navigator.clipboard.writeText(text);
}

/** Hand the browser a file made from text the server built. */
export function download(filename: string, mime: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Store a PDF as the person's own file and attach it to a source. */
export async function uploadPdf(referenceId: string, file: File): Promise<string | null> {
  try {
    const res = await fetch('/api/artifact/upload', {
      method: 'POST', credentials: 'include', body: file,
      headers: { 'Content-Type': 'application/pdf', 'X-Filename': encodeURIComponent(file.name), 'X-Title': encodeURIComponent(file.name), 'X-Domain': 'research' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !data.dtuId) return data?.error || 'The PDF could not be uploaded.';
    const r = await call('reference-attach-pdf', { referenceId, url: `/api/artifact/${data.dtuId}/stream`, filename: file.name });
    return r.ok ? null : r.error || 'The PDF was uploaded but not attached.';
  } catch { return 'The PDF could not be sent. Check your connection and try again.'; }
}

/** A stored time as a plain local date. */
export const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
