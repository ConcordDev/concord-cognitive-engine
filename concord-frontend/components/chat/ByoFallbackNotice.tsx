'use client';

// ByoFallbackNotice — shown on a chat reply when the user's own model key
// failed and Concord's free brain answered instead. The server builds the
// notice (server/lib/byo-keys.js#byoFallbackNotice) from the provider id and
// a safe "<provider>_<status>" code only; this component just shows it and
// links to the keys page. Renders nothing when there was no fallback.

import Link from 'next/link';

export interface ByoFallback {
  provider: string;
  error: string;
  message: string;
}

/** Accept only the shape the server sends; anything else is ignored. */
export function readByoFallback(v: unknown): ByoFallback | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.provider !== 'string' || typeof o.error !== 'string' || typeof o.message !== 'string') return undefined;
  if (!o.message.trim()) return undefined;
  return { provider: o.provider, error: o.error, message: o.message };
}

export default function ByoFallbackNotice({ fallback }: { fallback?: ByoFallback | null }) {
  if (!fallback) return null;
  return (
    <p
      role="status"
      className="mt-1.5 max-w-prose rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-200"
    >
      {fallback.message}{' '}
      <Link href="/lenses/byo-keys" className="underline hover:text-amber-100">
        Check your key
      </Link>
    </p>
  );
}
