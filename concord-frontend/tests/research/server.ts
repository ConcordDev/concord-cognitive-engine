/** A small stand-in for the research server: it keeps what it is told and logs every call. */
import React from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Highlight, Note, Source } from '@/components/research/desk/data';

type Reply = { ok: boolean; result?: unknown; error?: string; reason?: string };
type Handler = (input: Record<string, any>) => Reply | Promise<Reply>;
export const good = (result: unknown = {}): Reply => ({ ok: true, result });
export const bad = (error: string): Reply => ({ ok: false, error });

export const source = (over: Partial<Source> = {}): Source => ({
  id: 'r1', title: 'Attention Is All You Need', authors: 'Vaswani, Ashish; Shazeer, Noam; Parmar, Niki', year: 2017, type: 'article', journal: 'NeurIPS',
  doi: '10.48550/arxiv.1706.03762', abstract: 'We propose the Transformer.', tags: ['ml'], status: 'to_read', ...over,
});
export const highlight = (over: Partial<Highlight> = {}): Highlight => ({ id: 'h1', referenceId: 'r1', page: 2, quote: 'attention alone', text: null, color: 'yellow', anchor: { page: 2, startOffset: 4, endOffset: 19 }, ...over });
export const note = (over: Partial<Note> = {}): Note => ({ id: 'n1', title: 'Residual notes', body: 'Start', tags: [], createdAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z', ...over });

export function makeServer() {
  const db = { sources: [source()], highlights: [] as Highlight[], notes: [] as Note[], collections: [] as { id: string; name: string; referenceIds: string[]; referenceCount: number }[] };
  const calls: { action: string; input: Record<string, any> }[] = [];
  const on: Record<string, Handler> = {
    'reference-list': () => good({ references: db.sources }),
    'collection-list': () => good({ collections: db.collections }),
    'annotation-list': () => good({ annotations: db.highlights }),
    'notes-list': () => good({ notes: db.notes }),
    'templates-list': () => good({ templates: [{ id: 't1', title: 'Paper summary', body: 'Claim:' }] }),
    'note-get': ({ id }) => { const n = db.notes.find((x) => x.id === id); return n ? good({ note: n }) : bad('not found'); },
    'note-create': (i) => { const n = note({ id: `n${db.notes.length + 1}`, title: i.title || 'Untitled', body: i.body || '' }); db.notes = [n, ...db.notes]; return good({ note: n }); },
    'note-snapshot': () => good(), 'note-snapshots': () => good({ snapshots: [] }),
    'note-update': ({ id, ...rest }) => { db.notes = db.notes.map((n) => (n.id === id ? { ...n, ...rest } : n)); return good({ note: db.notes.find((n) => n.id === id) }); },
    'note-delete': ({ id }) => { db.notes = db.notes.filter((n) => n.id !== id); return good(); },
    'notes-search': ({ query }) => good({ hits: db.notes.filter((n) => n.body.includes(query)).map((n) => ({ id: n.id })) }),
    'backlinks-for': () => good({ backlinks: [] }), 'reference-related': () => good({ related: [] }),
    'cite-format': ({ style }) => good({ citation: `cited in ${style}` }),
    'literature-reviews-list': () => good({ reviews: [] }),
    'groups-list': () => good({ groups: [] }), 'reference-twins': () => good({ groups: [] }),
    'note-graph': () => good({ nodes: [], edges: [] }),
    'reference-verify': ({ id }) => { db.sources = db.sources.map((r) => (r.id === id ? { ...r, check: { state: 'verified', at: 'now', by: 'Crossref' } } : r)); const r = db.sources.find((x) => x.id === id); return r ? good({ reference: r }) : bad('not found'); },
    'reference-add': (i) => { const r = source({ id: `r${db.sources.length + 1}`, abstract: null, doi: null, tags: [], ...i } as Partial<Source>); db.sources = [r, ...db.sources]; return good({ reference: r }); },
    'reference-delete': ({ id }) => { db.sources = db.sources.filter((r) => r.id !== id); return good(); },
    'reference-update': ({ id, ...rest }) => { db.sources = db.sources.map((r) => (r.id === id ? { ...r, ...rest, tags: rest.tags.map((t: string) => t.trim()).filter(Boolean) } : r)); return good({ reference: db.sources.find((r) => r.id === id) }); },
    'reference-set-status': () => good(),
    'collection-create': ({ name }) => { const c = { id: `c${db.collections.length + 1}`, name, referenceIds: [] as string[], referenceCount: 0 }; db.collections = [...db.collections, c]; return good({ collection: c }); },
    'collection-add-reference': ({ collectionId, referenceId, remove }) => { db.collections = db.collections.map((c) => { if (c.id !== collectionId) return c; const ids = remove ? c.referenceIds.filter((x) => x !== referenceId) : [...c.referenceIds, referenceId]; return { ...c, referenceIds: ids, referenceCount: ids.length }; }); return good(); },
    'collection-delete': ({ id }) => { db.collections = db.collections.filter((c) => c.id !== id); return good(); },
  };
  const lensCall = async (_domain: string, action: string, input: Record<string, any> = {}): Promise<Reply> => {
    calls.push({ action, input });
    if (!on[action]) throw new Error(`The test server has no "${action}"`);
    return on[action](input);
  };
  return { db, on, calls, lensCall, sent: (action: string) => calls.filter((c) => c.action === action).map((c) => c.input) };
}
export type Server = ReturnType<typeof makeServer>;

export function show(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(ui, { wrapper: ({ children }: { children: React.ReactNode }) => React.createElement(QueryClientProvider, { client: qc }, children) }) };
}
