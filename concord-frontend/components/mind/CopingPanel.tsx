'use client';

/** CopingPanel — pick what you're dealing with, get a short list of things to try. */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

const TRIGGERS = ['anxiety', 'depression', 'stress', 'anger', 'grief'] as const;
interface Result { strategies: string[]; note?: string }

export function CopingPanel() {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const toggle = (t: string) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  async function run() {
    if (!picked.length) { setError('Pick at least one.'); return; }
    setBusy(true); setError(null);
    const r = await lensRun<Result>('mental-health', 'copingStrategies', { triggers: picked });
    setBusy(false);
    if (r.data?.ok === false || !r.data?.result) { setError(r.data?.error || 'Could not get strategies. Try again.'); setResult(null); return; }
    setResult(r.data.result);
  }
  const chip = (on: boolean) => `min-h-[44px] px-4 rounded-full border text-sm capitalize ${on ? 'bg-white/20 border-white/60' : 'border-white/20'}`;
  return (
    <section aria-label="Things to try" className="space-y-3">
      <h3 className="text-sm font-semibold">What are you dealing with?</h3>
      <div className="flex flex-wrap gap-2">
        {TRIGGERS.map((t) => <button key={t} aria-pressed={picked.includes(t)} onClick={() => toggle(t)} className={chip(picked.includes(t))}>{t}</button>)}
      </div>
      <button onClick={run} disabled={busy} className="min-h-[44px] px-4 rounded-lg border border-white/40 text-sm flex items-center gap-2 disabled:opacity-40">
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} Show me things to try
      </button>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {result && (
        <ul className="space-y-1.5 text-sm">
          {result.note && <li className="opacity-80">{result.note}</li>}
          {result.strategies.map((s, i) => <li key={i} className="rounded border border-white/10 px-3 py-2">{s}</li>)}
        </ul>
      )}
    </section>
  );
}
