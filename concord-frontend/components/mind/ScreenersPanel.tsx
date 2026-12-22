'use client';

/**
 * ScreenersPanel — PHQ-9 and GAD-7. Questions and scoring come from the
 * server. A screener is a prompt to talk to someone, not a diagnosis. An
 * answer above zero on PHQ-9 item 9 opens the crisis card straight away.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';

interface Def { id: string; name: string; about: string }
interface Items { id: string; name: string; prompt: string; items: string[]; options: Array<{ value: number; label: string }> }
interface Done { score: number; band: string; max: number; date: string }
interface Past { id: string; screener: string; score: number; band: string; date: string }

export function ScreenersPanel() {
  const [defs, setDefs] = useState<Def[]>([]);
  const [open, setOpen] = useState<Items | null>(null);
  const [answers, setAnswers] = useState<Array<number | null>>([]);
  const [done, setDone] = useState<Done | null>(null);
  const [risk, setRisk] = useState(false);
  const [past, setPast] = useState<Past[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadPast = useCallback(async () => {
    const r = await lensRun('mental-health', 'screener-history', {});
    setPast((r.data?.result as { entries?: Past[] } | undefined)?.entries || []);
  }, []);

  useEffect(() => {
    void (async () => {
      const r = await lensRun('mental-health', 'screener-items', {});
      if (r.data?.ok === false) { setError(r.data?.error || 'Could not load the check-ups.'); return; }
      setDefs((r.data?.result as { screeners?: Def[] } | undefined)?.screeners || []);
      await loadPast();
    })();
  }, [loadPast]);

  const begin = async (id: string) => {
    const r = await lensRun('mental-health', 'screener-items', { id });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not open that check-up.'); return; }
    const it = r.data?.result as Items;
    setOpen(it); setAnswers(it.items.map(() => null)); setDone(null); setRisk(false); setError(null);
  };

  const submit = async () => {
    if (!open) return;
    if (answers.some((a) => a == null)) { setError('Answer every question first.'); return; }
    const r = await lensRun('mental-health', 'screener-score', { id: open.id, answers });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not score that.'); return; }
    const res = r.data?.result as { entry: Done; riskFlag: boolean };
    setDone(res.entry); setRisk(!!res.riskFlag); setOpen(null); setError(null);
    await loadPast();
  };

  return (
    <div className="space-y-3">
      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}
      {risk && <CrisisCard onDismiss={() => setRisk(false)} />}

      {done && (
        <div role="status" className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
          <p className="text-2xl font-semibold text-zinc-100">{done.score} <span className="text-sm text-zinc-400">out of {done.max}</span></p>
          <p className="text-sm text-zinc-200">{done.band}</p>
          <p className="mt-2 text-xs text-zinc-400">This is a screening score, not a diagnosis. If the number worries you, or things feel hard, a doctor or therapist can talk it through. You can add it to a report for them.</p>
        </div>
      )}

      {!open && (
        <div className="grid gap-2 sm:grid-cols-2">
          {defs.map((d) => (
            <button key={d.id} type="button" onClick={() => begin(d.id)}
              className="text-left bg-zinc-900/70 border border-zinc-800 hover:border-zinc-600 rounded-xl p-4 min-h-[56px]">
              <span className="block text-sm font-medium text-zinc-100">{d.name}</span>
              <span className="block text-xs text-zinc-400">{d.about} · takes about 2 minutes</span>
            </button>
          ))}
        </div>
      )}

      {open && (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
          <h3 className="text-sm font-semibold text-zinc-100">{open.name}</h3>
          <p className="text-xs text-zinc-400">{open.prompt}</p>
          {open.items.map((q, i) => (
            <fieldset key={i} className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
              <legend className="px-1 text-sm text-zinc-200">{i + 1}. {q}</legend>
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                {open.options.map((o) => (
                  <label key={o.value} className={`flex items-center gap-2 text-xs rounded-lg border px-2 min-h-[40px] ${answers[i] === o.value ? 'border-sky-500 text-zinc-100' : 'border-zinc-800 text-zinc-300'}`}>
                    <input type="radio" name={`q${i}`} value={o.value} checked={answers[i] === o.value}
                      onChange={() => setAnswers((a) => a.map((x, k) => (k === i ? o.value : x)))} />
                    {o.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-500 text-white rounded-lg min-h-[40px]">See my score</button>
            <button type="button" onClick={() => setOpen(null)} className="px-4 py-2 text-sm text-zinc-300 border border-zinc-700 rounded-lg min-h-[40px]">Not now</button>
          </div>
        </form>
      )}

      {past.length > 0 && !open && (
        <div>
          <h3 className="text-xs font-semibold text-zinc-300 mb-1">Earlier results</h3>
          <ul className="space-y-1">
            {past.map((p) => (
              <li key={p.id} className="text-sm text-zinc-300 bg-zinc-900/70 border border-zinc-800 rounded-lg px-3 py-2">
                {p.date} · {p.screener === 'phq9' ? 'PHQ-9' : 'GAD-7'} · {p.score} · {p.band}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
