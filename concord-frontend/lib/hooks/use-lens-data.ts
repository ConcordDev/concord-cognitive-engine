/**
 * useLensData — Auto-seeding lens data hook
 *
 * Combines artifact fetching with auto-seeding: if the backend returns empty
 * for a domain+type, the provided seed data is bulk-created automatically.
 * This enables zero-config migration from MOCK_* to real persistence.
 *
 * Usage:
 *   const { items, isLoading, create, update, remove } = useLensData('music', 'track', {
 *     seed: SEED_TRACKS.map(t => ({ title: t.name, data: t })),
 *   });
 */

import { useEffect, useRef, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useGuest } from '@/lib/guest';

export interface LensItem<T = Record<string, unknown>> {
  id: string;
  /** Present on every raw artifact the backend returns via the generic
   *  `lens.list`/`lens.get` path (server.js hands back the artifact object
   *  as-is, constructed with `ownerId` at `lens.create` time). Optional
   *  because a few lenses (e.g. events) synthesize a `LensItem`-shaped
   *  object from a domain-specific backend response that has no owner
   *  concept of its own — those call sites simply won't have it. */
  ownerId?: string;
  title: string;
  data: T;
  meta: { tags: string[]; status: string; visibility: string; [key: string]: unknown };
  createdAt: string;
  updatedAt: string;
  version: number;
}

interface SeedItem {
  title?: string;
  data?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

interface UseLensDataOptions {
  /** Seed items to auto-create when backend is empty */
  seed?: SeedItem[];
  /** Additional query filters */
  search?: string;
  tags?: string[];
  status?: string;
  limit?: number;
  /** Disable auto-seeding */
  noSeed?: boolean;
  /** Disable the query entirely */
  enabled?: boolean;
}

const NO_ITEMS: LensItem<never>[] = [];

export function useLensData<T = Record<string, unknown>>(
  domain: string,
  type: string,
  options: UseLensDataOptions = {}
) {
  const { seed = [], search, tags, status, limit = 200, noSeed = false, enabled = true } = options;
  const qc = useQueryClient();
  const seeded = useRef(false);
  // GB-1536: guests never seed (no writes, ever) and instead see the
  // seed arrays as labelled sample content when the shelf is empty.
  const guest = useGuest();

  // Fetch artifacts from backend
  const { data: response, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['lens', domain, 'list', { type, search, tags, status, limit }],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set('type', type);
      if (search) params.set('search', search);
      if (tags?.length) params.set('tags', tags.join(','));
      if (status) params.set('status', status);
      if (limit) params.set('limit', String(limit));
      const { data } = await api.get(`/api/lens/${domain}?${params.toString()}`);
      return data as { ok: boolean; artifacts: LensItem<T>[]; total: number };
    },
    enabled,
    // FIX-aviation-012: keep the previous page of results in place while
    // a changed query key (search / tags / status) refetches. Without
    // this, every keystroke in a panel's search field makes the query
    // pending, consumers render their isLoading branch, and panels that
    // gate the whole bench on isLoading (aviation's ArtifactBench)
    // unmount the search input mid-typing — focus falls to the page and
    // the lens's tab hotkeys start eating the rest of the string.
    placeholderData: keepPreviousData,
    staleTime: 30000,
    // Don't retry on connection refused (server bouncing) or 5xx —
    // a flapping backend used to spam console.error 20-30× per lens
    // visit (neuro had 28 errors per visit). Bounded retry on
    // transient network errors only.
    retry: (failureCount, err) => {
      const e = err as Error & { response?: { status?: number }; code?: string };
      if (e?.response?.status && e.response.status >= 500) return false;
      if (e?.code === 'ECONNREFUSED' || /Network error/i.test(e?.message || '')) return false;
      return failureCount < 1;
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
  });

  // Auto-seed if backend returned empty and we have seed data.
  // ONLY in development — in production, empty means genuinely empty,
  // and seeding would mask real auth/connection failures.
  // GB-1536: a guest NEVER triggers the /bulk seed write, in ANY
  // NODE_ENV — the sample rendering below replaces it for guests.
  const isDev = process.env.NODE_ENV === 'development';
  useEffect(() => {
    if (guest || !isDev || noSeed || seeded.current || !response || isLoading) return;
    if (response.ok && response.total === 0 && seed.length > 0) {
      seeded.current = true;
      // @env-config-ok: 1min poll for live-data lenses
      api.post(`/api/lens/${domain}/bulk`, { type, items: seed }, { timeout: 60000 })
        .then(() => {
          qc.invalidateQueries({ queryKey: ['lens', domain, 'list'] });
        })
        .catch((err) => {
          console.error(`[useLensData] Bulk seed failed for ${domain}/${type}:`, err?.message || err);
          seeded.current = false;
        });
    }
  }, [guest, isDev, response, isLoading, domain, type, seed, noSeed, qc]);

  // GB-1536 §5: sample content for guests. When a guest's list is empty
  // and the lens ships a SEED_* array, render those rows client-side,
  // read-only, flagged meta.sample — views label them "Example — sign
  // up to make your own". They are never written anywhere; mutations
  // against them are refused by the guest backstop in the API client.
  // One shared empty list: a fresh [] per render re-fires every caller's
  // useMemo/useEffect on `items` while loading or after an error.
  const realItems: LensItem<T>[] = response?.artifacts || (NO_ITEMS as LensItem<T>[]);
  const showSamples = guest && !isLoading && !!response?.ok && realItems.length === 0 && seed.length > 0;
  const sampleItems: LensItem<T>[] = showSamples
    ? seed.map((s, i) => ({
        id: `sample-${domain}-${type}-${i}`,
        title: s.title || 'Example',
        data: (s.data || {}) as T,
        meta: {
          tags: [],
          status: 'sample',
          visibility: 'public',
          ...((s.meta || {}) as Record<string, unknown>),
          sample: true,
        },
        createdAt: '',
        updatedAt: '',
        version: 0,
      }))
    : [];
  const items: LensItem<T>[] = showSamples ? sampleItems : realItems;
  const isSample = showSamples;

  // Create mutation
  const createMut = useMutation({
    mutationFn: async (input: { title?: string; data?: Partial<T>; meta?: Record<string, unknown> }) => {
      const { data } = await api.post(`/api/lens/${domain}`, { type, ...input });
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lens', domain, 'list'] }),
  });

  // Update mutation
  const updateMut = useMutation({
    mutationFn: async ({ id, ...rest }: { id: string; title?: string; data?: Partial<T>; meta?: Record<string, unknown> }) => {
      const { data } = await api.put(`/api/lens/${domain}/${id}`, rest);
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lens', domain, 'list'] }),
  });

  // Delete mutation
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.delete(`/api/lens/${domain}/${id}`);
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lens', domain, 'list'] }),
  });

  const create = useCallback(
    (input: { title?: string; data?: Partial<T>; meta?: Record<string, unknown> }) => createMut.mutateAsync(input),
    [createMut]
  );
  const update = useCallback(
    (id: string, input: { title?: string; data?: Partial<T>; meta?: Record<string, unknown> }) => updateMut.mutateAsync({ id, ...input }),
    [updateMut]
  );
  const remove = useCallback(
    (id: string) => deleteMut.mutateAsync(id),
    [deleteMut]
  );

  return {
    items,
    // GB-1536: true when `items` are guest sample rows (views label
    // them "Example — sign up to make your own" and keep them read-only).
    isSample,
    total: isSample ? items.length : response?.total || 0,
    isLoading,
    isError,
    error,
    isSeeding: createMut.isPending,
    refetch,
    create,
    update,
    remove,
    createMut,
    updateMut,
    deleteMut,
  };
}
