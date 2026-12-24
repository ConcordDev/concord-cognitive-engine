'use client';

/**
 * ApprovalCard — Kay prepared something only the person may do: send, agree,
 * bill, pay or delete. The button runs that exact action as the person;
 * nothing has happened before it is pressed. Pressed once, it stays done, so
 * reopening the conversation can't run it twice.
 */

import { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

const key = (id?: string) => (id ? `concord:approved:${id}` : '');
const wasDone = (id?: string) => { try { return !!id && localStorage.getItem(key(id)) === '1'; } catch { return false; } };

type Row = { name: string; value: string };
/** What will be sent, in words. Record ids mean nothing to a person, so they are left out. */
export function detailRows(input: Record<string, unknown>): Row[] {
  const plain = (k: string) => { const t = k.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join('; ')
    : v && typeof v === 'object' ? Object.entries(v).filter(([k]) => !isId(k)).map(([k, x]) => `${plain(k)} ${show(x)}`).join(', ') : String(v));
  return Object.entries(input).filter(([k, v]) => !isId(k) && v != null && v !== '').map(([k, v]) => ({ name: plain(k), value: show(v) }));
}
const isId = (k: string) => k === 'id' || /(?:Id|_id)$/.test(k);

export function ApprovalCard({ id, title, about, domain, action, input }: {
  id?: string; title: string; about?: string; domain: string; action: string; input: Record<string, unknown>;
}) {
  const [state, setState] = useState<'waiting' | 'busy' | 'done' | 'left'>(() => (wasDone(id) ? 'done' : 'waiting'));
  const [error, setError] = useState('');
  // A thread's step is already described in words. Only what the person would fill in is worth listing.
  const rows = detailRows(domain === 'handoff' ? (input.input as Record<string, unknown> | undefined) ?? {} : input);

  const press = async () => {
    setState('busy'); setError('');
    const { data } = await lensRun({ domain, action, input, inlineError: true });
    if (data?.ok) {
      try { if (id) localStorage.setItem(key(id), '1'); } catch { /* private window: the card still shows done */ }
      setState('done');
    } else { setError(data?.message || 'That did not work. Nothing was changed.'); setState('waiting'); }
  };

  return (
    <div data-testid="approval-card" className="max-w-md rounded-lg border border-amber-400/40 bg-[var(--nb-sheet,rgba(24,24,27,0.5))] p-3 text-sm">
      <p className="font-medium text-[color:var(--nb-ink,#f4f4f5)]">{title}</p>
      {about ? <p className="mt-0.5 text-[color:var(--nb-ink,#f4f4f5)]">{about}</p> : null}
      {rows.length ? (
        <dl className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-[color:var(--nb-muted,#a1a1aa)]">
          {rows.map((r) => <div key={r.name} className="flex gap-2"><dt className="shrink-0">{r.name}</dt><dd className="min-w-0 break-words text-[color:var(--nb-ink,#f4f4f5)]">{r.value}</dd></div>)}
        </dl>
      ) : null}
      {state === 'done' ? <p role="status" className="mt-2 flex items-center gap-1.5 text-emerald-400"><Check className="h-4 w-4" aria-hidden />Done</p>
        : state === 'left' ? <p role="status" className="mt-2 text-[color:var(--nb-muted,#a1a1aa)]">Not done. Nothing was changed.</p>
          : (
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => void press()} disabled={state === 'busy'} className="flex min-h-10 items-center gap-1.5 rounded-md bg-amber-400 px-3 font-medium text-black hover:bg-amber-300 disabled:opacity-60">
                {state === 'busy' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Yes, do it
              </button>
              <button type="button" onClick={() => setState('left')} disabled={state === 'busy'} className="min-h-10 rounded-md px-3 text-[color:var(--nb-muted,#a1a1aa)] hover:text-[color:var(--nb-ink,#f4f4f5)]">Not now</button>
            </div>
          )}
      {error ? <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p> : null}
    </div>
  );
}
