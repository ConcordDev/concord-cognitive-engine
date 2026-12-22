'use client';

/**
 * Consulting proposal signing — /portal/proposal/[token]
 *
 * The client reads the proposal and signs it themselves with a typed name and
 * an explicit consent tick. Concord records the name, the time and the
 * address the request came from. The consultant cannot sign for them.
 * Public routes: GET /api/consulting/portal/proposal/:token and
 * POST /api/consulting/portal/proposal/:token/sign.
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

interface ClientProposal {
  title: string; client: string; value: number; status: string;
  sections: { key: string; content: string }[];
  signature: { signerName: string; signedAt: string } | null;
  expiresAt: string | null;
}

type Load = { kind: 'loading' } | { kind: 'ready'; proposal: ClientProposal } | { kind: 'gone'; message: string };

const GONE: Record<string, string> = {
  link_not_found: 'This link does not match anything. Check that you copied all of it.',
  link_expired: 'This link has expired. Ask the sender for a new one.',
};

const heading = (key: string) => key.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export default function ProposalSignPage() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<Load>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/consulting/portal/proposal/${encodeURIComponent(token)}`);
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) setState({ kind: 'ready', proposal: body.result.proposal });
      else setState({ kind: 'gone', message: GONE[body?.error] || 'This page could not be loaded. Try again in a moment.' });
    } catch {
      setState({ kind: 'gone', message: 'Could not reach the server. Check your connection and reload.' });
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function sign() {
    setError('');
    if (!name.trim()) { setError('Type your full name to sign.'); return; }
    if (!consent) { setError('Tick the box to agree to sign electronically.'); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/consulting/portal/proposal/${encodeURIComponent(token)}/sign`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signerName: name.trim(), consent: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) setState({ kind: 'ready', proposal: body.result.proposal });
      else setError(body?.error === 'already_signed' ? 'This proposal was already signed.' : GONE[body?.error] || 'Your signature was not saved. Try again.');
    } catch {
      setError('Your signature was not saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-stone-50 px-5 py-10 text-stone-900">
      {state.kind === 'loading' && <p role="status" aria-busy="true">Opening…</p>}
      {state.kind === 'gone' && (
        <div role="alert" className="rounded-lg border border-stone-300 bg-white p-5">
          <h1 className="text-lg font-semibold">This link is not available</h1>
          <p className="mt-2 text-sm text-stone-700">{state.message}</p>
        </div>
      )}
      {state.kind === 'ready' && (
        <article className="rounded-lg border border-stone-300 bg-white p-6">
          <p className="text-xs uppercase tracking-wide text-stone-500">Proposal for {state.proposal.client}</p>
          <h1 className="mt-1 text-2xl font-semibold">{state.proposal.title}</h1>
          {state.proposal.value > 0 && (
            <p className="mt-1 text-sm text-stone-700">Estimated value: {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(state.proposal.value)}</p>
          )}
          {state.proposal.sections.map((sec) => (
            <section key={sec.key} className="mt-5">
              <h2 className="text-sm font-semibold">{heading(sec.key)}</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm text-stone-800">{sec.content}</p>
            </section>
          ))}
          {state.proposal.signature ? (
            <p className="mt-6 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="signed-line">
              Signed by {state.proposal.signature.signerName} on {new Date(state.proposal.signature.signedAt).toLocaleDateString()}.
            </p>
          ) : (
            <form className="mt-6 space-y-3 border-t border-stone-200 pt-4" onSubmit={(e) => e.preventDefault()}>
              <label className="block text-sm">Your full name
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
                  className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-3 text-sm" />
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-5 w-5" />
                <span>I agree to sign this proposal electronically. Typing my name is my signature.</span>
              </label>
              {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
              <button type="button" disabled={busy} onClick={sign} className="min-h-11 rounded bg-emerald-700 px-4 text-sm font-medium text-white disabled:opacity-60">Sign proposal</button>
              <p className="text-xs text-stone-500">Concord records your name, the time and the address you signed from.</p>
            </form>
          )}
        </article>
      )}
    </main>
  );
}
