'use client';

/**
 * ProposalsPanel: what Concord's own checks suggest, waiting for a yes or a no.
 * The answer is recorded and nothing else happens; one that nobody answers
 * expires by itself (server/lib/governance/auto-proposal.js). Admin only,
 * enforced by the server.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Proposal {
  id: string; summary: string; body: string | null; severity: string | null; status: string;
  suggested_action: string | null; created_at: string | number; expires_at: string | null; decision_note: string | null;
}
const day = (v: string | number | null) => {
  const d = new Date(typeof v === 'number' ? v * 1000 : v ?? NaN);
  return Number.isNaN(d.getTime()) ? 'an unknown date' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const REFUSED: Record<string, string> = {
  already_approved: 'Someone already approved that one.',
  already_rejected: 'Someone already rejected that one.',
  already_expired: 'That one expired before you answered.',
};

export function ProposalsPanel() {
  const [data, setData] = useState<{ open: number; proposals: Proposal[] } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun<{ open: number; proposals: Proposal[] }>('reflex', 'recent_proposals', { limit: 50 });
    if (r.data?.ok && r.data.result?.proposals) setData(r.data.result);
    else setMessage("Couldn't load suggestions.");
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const decide = async (p: Proposal, decision: 'approved' | 'rejected') => {
    setBusy(p.id);
    const r = await lensRun<{ ok: boolean; reason?: string }>('reflex', 'decide_proposal', { id: p.id, decision, note: notes[p.id] || '' });
    const why = r.data?.result?.reason || r.data?.reason || '';
    const worked = r.data?.ok && r.data.result?.ok !== false;
    setMessage(worked ? `Recorded as ${decision}.` : REFUSED[why] || "That answer wasn't saved. Try again.");
    setBusy(null);
    void load();
  };

  const open = data?.proposals.filter((p) => p.status === 'open') || [];
  const closed = data?.proposals.filter((p) => p.status !== 'open').slice(0, 10) || [];
  return (
    <section data-testid="proposals-panel" className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
      <h2 className="text-sm font-semibold text-zinc-100">Suggestions waiting for you{data ? ` (${data.open})` : ''}</h2>
      <p className="mt-1 text-xs text-zinc-400">Found by Concord&apos;s own checks. Your answer is recorded; nothing runs because of it.</p>
      {message && <p role="status" className="mt-2 text-xs text-amber-200">{message}</p>}
      {!data && !message && <p className="mt-3 text-xs text-zinc-400">Loading suggestions…</p>}
      {data && !open.length && <p className="mt-3 text-xs text-zinc-300">Nothing to decide.</p>}
      <ul className="mt-2 divide-y divide-zinc-800">
        {open.map((p) => (
          <li key={p.id} className="py-3">
            <details>
              <summary className="cursor-pointer break-words text-sm text-zinc-100">{p.summary}</summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-xs text-zinc-300">{p.body}</p>
              {p.suggested_action && <p className="mt-2 break-words text-xs text-zinc-300">Suggested: {p.suggested_action}</p>}
            </details>
            <p className="mt-1 text-xs text-zinc-400">{p.severity ? `${p.severity}, ` : ''}raised {day(p.created_at)}, expires {day(p.expires_at)}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                aria-label={`Reason for ${p.summary}`}
                placeholder="Reason (optional)"
                value={notes[p.id] || ''}
                onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))}
                className="min-w-0 flex-1 basis-48 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
              />
              <button type="button" disabled={busy === p.id} onClick={() => void decide(p, 'approved')} className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60">Approve</button>
              <button type="button" disabled={busy === p.id} onClick={() => void decide(p, 'rejected')} className="rounded-md border border-zinc-600 px-3 py-1.5 text-xs font-medium text-zinc-100 disabled:opacity-60">Reject</button>
            </div>
          </li>
        ))}
      </ul>
      {closed.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-zinc-200">Recently closed</summary>
          <ul className="mt-2 space-y-1 text-xs text-zinc-300">
            {closed.map((p) => <li key={p.id} className="break-words">{p.status}: {p.summary}{p.decision_note ? ` (${p.decision_note})` : ''}</li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
