'use client';

// ByoFallbackNotice — shown on a chat reply when the user's own model key
// failed and Concord's free brain answered instead. The server builds the
// notice (server/lib/byo-keys.js#byoFallbackNotice) from the provider id and
// a safe "<provider>_<status>" code only; this component just shows it and
// links to the keys page. Renders nothing when there was no fallback.
//
// It also carries the user's OWN limit refusal (byoLimit: their rate limit or
// monthly budget cap stopped the call and nothing answered). The reply text
// already is that message, so the notice adds only its one next step.

import Link from 'next/link';

export interface ByoFallback {
  provider: string;
  error: string;
  message: string;
  /** Present only on a limit refusal: the one next step. */
  action?: { label: string; href: string };
}

/** Accept only the shape the server sends; anything else is ignored. */
export function readByoFallback(v: unknown): ByoFallback | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.provider !== 'string' || typeof o.error !== 'string' || typeof o.message !== 'string') return undefined;
  if (!o.message.trim()) return undefined;
  return { provider: o.provider, error: o.error, message: o.message };
}

/**
 * The user's own limit refusal (server/lib/byo-keys.js#byoLimitNotice). Its
 * action must be a same-site path, so a bad payload can never link elsewhere.
 */
export function readByoLimit(v: unknown): ByoFallback | undefined {
  const base = readByoFallback(v);
  if (!base) return undefined;
  const a = (v as { action?: unknown }).action as { label?: unknown; href?: unknown } | undefined;
  if (!a || typeof a.label !== 'string' || !a.label.trim() || typeof a.href !== 'string') return undefined;
  if (!a.href.startsWith('/') || a.href.startsWith('//')) return undefined;
  return { ...base, action: { label: a.label, href: a.href } };
}

/** A fallback notice if there is one, otherwise a limit refusal. */
export function readByoNotice(fallback: unknown, limit: unknown): ByoFallback | undefined {
  return readByoFallback(fallback) ?? readByoLimit(limit);
}

export default function ByoFallbackNotice({ fallback }: { fallback?: ByoFallback | null }) {
  if (!fallback) return null;
  if (fallback.action) {
    // Limit refusal: the reply already says why, so show only the next step.
    return (
      <p role="status" className="mt-1.5 text-xs">
        <Link
          href={fallback.action.href}
          data-testid="byo-limit-action"
          className="inline-block rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-200 underline-offset-2 hover:underline"
        >
          {fallback.action.label}
        </Link>
      </p>
    );
  }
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
