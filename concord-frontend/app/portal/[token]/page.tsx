'use client';

/**
 * Consulting client portal — /portal/[token]
 *
 * A client with no Concord account opens the link their consultant sent and
 * reads the shared deliverable. They answer it themselves, with their own
 * name; the consultant cannot record an answer for them. Public routes:
 * GET /api/consulting/portal/:token and POST /api/consulting/portal/:token/respond.
 * Nothing here is invented: every word of the deliverable comes from the
 * server, and an unknown, revoked or expired link says exactly that.
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

interface ClientShare {
  title: string; client: string; engagementName: string; summary: string; link: string;
  sharedAt: string; approvalStatus: string; approvalNote: string; approvedBy: string;
  approvedAt: string | null; expiresAt: string | null;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; share: ClientShare }
  | { kind: 'gone'; message: string };

const STATUS_WORDS: Record<string, string> = {
  awaiting: 'Waiting for your answer',
  approved: 'You approved this',
  rejected: 'You declined this',
  'changes-requested': 'You asked for changes',
};

const GONE: Record<string, string> = {
  link_not_found: 'This link does not match anything. Check that you copied all of it.',
  link_revoked: 'The sender turned this link off. Ask them for a new one.',
  link_expired: 'This link has expired. Ask the sender for a new one.',
};

export default function ClientPortalPage() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<Load>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/consulting/portal/${encodeURIComponent(token)}`);
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) setState({ kind: 'ready', share: body.result.share });
      else setState({ kind: 'gone', message: GONE[body?.error] || 'This page could not be loaded. Try again in a moment.' });
    } catch {
      setState({ kind: 'gone', message: 'Could not reach the server. Check your connection and reload.' });
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function answer(decision: 'approved' | 'changes-requested' | 'rejected') {
    setError('');
    if (!name.trim()) { setError('Type your name so the sender knows who answered.'); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/consulting/portal/${encodeURIComponent(token)}/respond`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, name: name.trim(), note: note.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) setState({ kind: 'ready', share: body.result.share });
      else setError(body?.error === 'already_approved' ? 'This was already approved and cannot be changed.' : GONE[body?.error] || 'Your answer was not saved. Try again.');
    } catch {
      setError('Your answer was not saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-xl bg-stone-50 px-5 py-10 text-stone-900">
      {state.kind === 'loading' && <p role="status" aria-busy="true">Opening…</p>}
      {state.kind === 'gone' && (
        <div role="alert" className="rounded-lg border border-stone-300 bg-white p-5">
          <h1 className="text-lg font-semibold">This link is not available</h1>
          <p className="mt-2 text-sm text-stone-700">{state.message}</p>
        </div>
      )}
      {state.kind === 'ready' && (
        <article className="rounded-lg border border-stone-300 bg-white p-6">
          <p className="text-xs uppercase tracking-wide text-stone-500">
            Shared with {state.share.client}{state.share.engagementName ? ` · ${state.share.engagementName}` : ''}
          </p>
          <h1 className="mt-1 text-2xl font-semibold">{state.share.title}</h1>
          {state.share.summary && <p className="mt-3 whitespace-pre-wrap text-sm text-stone-800">{state.share.summary}</p>}
          {state.share.link && (
            <p className="mt-3 text-sm">
              <a href={state.share.link} target="_blank" rel="noreferrer noopener" className="text-indigo-700 underline">Open the file</a>
            </p>
          )}
          <p className="mt-5 rounded bg-stone-100 px-3 py-2 text-sm" data-testid="portal-status">
            {STATUS_WORDS[state.share.approvalStatus] || state.share.approvalStatus}
            {state.share.approvedAt && ` — ${state.share.approvedBy}, ${new Date(state.share.approvedAt).toLocaleDateString()}`}
            {state.share.approvalNote && `: ${state.share.approvalNote}`}
          </p>
          {state.share.approvalStatus !== 'approved' && (
            <form className="mt-5 space-y-3" onSubmit={(e) => e.preventDefault()}>
              <label className="block text-sm">Your name
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
                  className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-3 text-sm" />
              </label>
              <label className="block text-sm">A note (optional)
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
                  className="mt-1 block w-full rounded border border-stone-400 px-3 py-2 text-sm" />
              </label>
              {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => answer('approved')} className="min-h-11 rounded bg-emerald-700 px-4 text-sm font-medium text-white disabled:opacity-60">Approve</button>
                <button type="button" disabled={busy} onClick={() => answer('changes-requested')} className="min-h-11 rounded border border-stone-500 px-4 text-sm">Ask for changes</button>
                <button type="button" disabled={busy} onClick={() => answer('rejected')} className="min-h-11 rounded border border-stone-500 px-4 text-sm">Decline</button>
              </div>
            </form>
          )}
          <p className="mt-6 text-xs text-stone-500">Concord records your answer and shows it to the sender. It does not take payments.</p>
        </article>
      )}
    </main>
  );
}
