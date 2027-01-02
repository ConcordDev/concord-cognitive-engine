'use client';

import { useState } from 'react';
import { ArrowRight, Loader2, Smartphone } from 'lucide-react';

type Props = {
  initialCode?: string;
  nextPath: string;
  navigate?: (path: string) => void;
};

export default function PairClaimPanel({
  initialCode = '',
  nextPath,
  navigate = (path) => window.location.assign(path),
}: Props) {
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/pwa/pair/claim', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) {
        throw new Error(body?.error || 'That sign-in code did not work. Ask for a fresh one.');
      }
      setClaimed(true);
      navigate(nextPath);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That sign-in code did not work.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mb-5 rounded-3xl border border-cyan-400/30 bg-cyan-950/15 p-5 sm:p-7"
      aria-label="Bring your Concord sign-in to this device"
    >
      <Smartphone className="h-7 w-7 text-cyan-300" />
      <h2 className="mt-4 text-xl font-semibold text-white">Bring your Concord sign-in to this browser</h2>
      <p className="mt-2 text-sm leading-6 text-zinc-300">
        Enter the five-minute, one-use code shown in Concord on your signed-in device.
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="min-w-0 flex-1 text-sm font-medium text-zinc-300">
          Sign-in code
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            autoComplete="one-time-code"
            inputMode="text"
            maxLength={24}
            required
            className="mt-2 block min-h-12 w-full rounded-xl border border-zinc-700 bg-slate-950 px-4 font-mono text-base tracking-[0.12em] text-white"
            placeholder="ABCD-EFGH-JK23"
          />
        </label>
        <button
          type="submit"
          disabled={busy || claimed || !code.trim()}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          {claimed ? 'Signed in' : busy ? 'Signing in…' : 'Sign in on this device'}
        </button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-amber-200">{error}</p>}
      {claimed && <p role="status" className="mt-3 text-sm text-emerald-200">Signed in. Opening Concord…</p>}
    </section>
  );
}
