'use client';

/**
 * useLensAction — run one lens action as a mutation, refresh what it changed, keep
 * the server's own refusal. `run()` resolves to the envelope so a form can stay open
 * on a refusal and close on success.
 */

import { useState } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { lensCall, type LensEnvelope } from '@/lib/lens-kit/api';

export function useLensAction<T = unknown>(domain: string, action: string, invalidate: QueryKey[] = []) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(input: Record<string, unknown> = {}): Promise<LensEnvelope<T>> {
    setPending(true); setError(null);
    try {
      const r = await lensCall<T>(domain, action, input);
      if (!r.ok) setError(r.error || 'refused');
      else await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      return r;
    } finally { setPending(false); }
  }
  return { run, pending, error, reset: () => setError(null) };
}
