'use client';

/**
 * AiLeftMeter — how much of today's free AI this person has left.
 *
 * Quiet by default: it shows nothing until a quarter or less is left, because
 * most of Concord does not need AI. When it is used up it says why (the first
 * sentence of the server's message, server/lib/ai-allowance.js), that
 * everything else still works, when AI comes back, and how to use your own key.
 * Text takes the chat page's ink colour where there is one, so it reads on both
 * the light page and the dark ones. `always` shows it at any
 * level (the AI keys page).
 */

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useSmartPolling } from '@/hooks/useSmartPolling';

export interface AiAllowance {
  percentLeft: number;
  out: boolean;
  message: string | null;
  resetsAt: string;
  usingOwnKey: boolean;
}

const LOW = 25;

export function resetTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function AiLeftMeter({ always = false, className = '' }: { always?: boolean; className?: string }) {
  const [data, setData] = useState<AiAllowance | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/ai-allowance', { credentials: 'include' });
      const j = r.ok ? await r.json() : null;
      setData(j?.ok && typeof j.percentLeft === 'number' ? j : null);
    } catch {
      setData(null);
    }
  }, []);
  useSmartPolling(load, 60_000);
  if (!data) return null;
  if (data.usingOwnKey) {
    return always ? <p className={`text-xs text-zinc-300 ${className}`}>Your own key is answering, so your free AI isn&apos;t being spent.</p> : null;
  }
  if (data.out) {
    return (
      <div role="status" data-testid="ai-left-out" className={`rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-[color:var(--nb-ink-2,#fef3c7)] ${className}`}>
        {(data.message || "You've used today's free AI.").split('. ')[0].replace(/\.?$/, '.')} Every app still works without it.
        AI is a bonus here, the creativity is still in your hands. Back at {resetTime(data.resetsAt)}, or{' '}
        <Link href="/lenses/byo-keys" className="underline underline-offset-2">use your own key</Link>.
      </div>
    );
  }
  if (!always && data.percentLeft > LOW) return null;
  return (
    <div data-testid="ai-left-meter" className={`flex items-center gap-2 text-xs text-[color:var(--nb-ink-2,#d4d4d8)] ${className}`}>
      <span
        role="meter"
        aria-label="Free AI left today"
        aria-valuenow={data.percentLeft}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-500/40"
      >
        <span className={`block h-full rounded-full ${data.percentLeft <= LOW ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${data.percentLeft}%` }} />
      </span>
      <span>{data.percentLeft}% of today&apos;s free AI left. Resets {resetTime(data.resetsAt)}.</span>
    </div>
  );
}
