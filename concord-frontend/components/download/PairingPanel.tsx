'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react';

type Pairing = {
  code: string;
  expiresAt: string;
};

function readExpiry(raw: string): number | null {
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export default function PairingPanel() {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!pairing) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  const issueCode = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const response = await fetch('/api/local/pair/start', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = (await response.json().catch(() => null)) as Pairing & {
        error?: string;
        code?: string;
      } | null;
      if (!response.ok || !body?.code || !body.expiresAt) {
        throw new Error(
          body?.error || 'Could not create a pairing code. Try again in a moment.',
        );
      }
      setPairing({ code: body.code, expiresAt: body.expiresAt });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create a pairing code.');
    } finally {
      setBusy(false);
    }
  };

  const expiry = pairing ? readExpiry(pairing.expiresAt) : null;
  const expired = expiry !== null && expiry <= now;
  const seconds = expiry === null ? null : Math.max(0, Math.ceil((expiry - now) / 1000));
  const countdown =
    seconds === null
      ? 'Use it promptly.'
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} remaining`;

  const copy = async () => {
    if (!pairing || !navigator.clipboard) return;
    await navigator.clipboard.writeText(pairing.code);
    setCopied(true);
  };

  return (
    <div className="rounded-2xl border border-cyan-500/25 bg-cyan-950/15 p-4">
      <p className="text-sm leading-6 text-zinc-300">
        Use this one-time code in the Concord Local companion on another computer.
        It expires after five minutes and can only be claimed once.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-amber-200">
          {error}
        </p>
      )}
      {!pairing ? (
        <button
          type="button"
          onClick={() => void issueCode()}
          disabled={busy}
          className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-cyan-300 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {busy ? 'Creating code…' : 'Create pairing code'}
        </button>
      ) : (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-3">
            <output
              aria-label="Pairing code"
              className="rounded-xl border border-cyan-400/30 bg-slate-950 px-4 py-3 font-mono text-xl font-semibold tracking-[0.18em] text-white"
            >
              {pairing.code}
            </output>
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-900"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : 'Copy code'}
            </button>
          </div>
          <p className={`mt-2 text-xs ${expired ? 'text-amber-200' : 'text-zinc-400'}`}>
            {expired ? 'This code expired. Create a fresh code.' : countdown}
          </p>
          {expired && (
            <button
              type="button"
              onClick={() => void issueCode()}
              className="mt-3 text-sm font-medium text-cyan-200 underline underline-offset-4"
            >
              Create a fresh code
            </button>
          )}
        </div>
      )}
    </div>
  );
}
