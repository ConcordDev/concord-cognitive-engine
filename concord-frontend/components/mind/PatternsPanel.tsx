'use client';

/**
 * PatternsPanel — your month, one tap per day, and plain sentences about what
 * goes with better and worse days. It says "too few days to tell yet" until
 * there are ten days of data, and says nothing at all until seven check-ins.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface CalDay { date: string; mood: number; count: number }
interface Cal { days: CalDay[]; loggedDays: number }
interface DayDetail { date: string; checkins: { id: string; mood: number; label: string | null; feelings: string[]; factors: string[]; note: string | null }[]; sleep: { hoursSlept: number; quality: number }[]; sits: { type: string; durationMin: number }[] }
interface Corr { name: string; samples: number; delta: number; effect: string }
interface CorrResult { tooFewDays?: boolean; daysCovered?: number; minDays?: number; hasData?: boolean; correlations: Corr[]; message?: string }
interface SleepResult { tooFewDays: boolean; daysCovered: number; minDays?: number; restedDays?: number; shortDays?: number; restedMood?: number | null; shortMood?: number | null; delta?: number | null }

const WORD = ['', 'Awful', 'Bad', 'Okay', 'Good', 'Great'];
const COLOR = ['', '#c2574f', '#d98a4e', '#c9b84e', '#7fae7a', '#5aa6a0'];
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MIN_CHECKINS = 7;

export function sentenceFor(c: Corr): string {
  const d = Math.abs(c.delta);
  const days = `${c.samples} day${c.samples === 1 ? '' : 's'}`;
  if (c.effect === 'lifts') return `On days you tagged ${c.name}, your mood was about ${d} higher than usual (${days}).`;
  if (c.effect === 'lowers') return `On days you tagged ${c.name}, your mood was about ${d} lower than usual (${days}).`;
  return `${c.name} made little difference to your mood (${days}).`;
}

export function PatternsPanel() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [cal, setCal] = useState<Cal | null>(null);
  const [corr, setCorr] = useState<CorrResult | null>(null);
  const [sleep, setSleep] = useState<SleepResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [detail, setDetail] = useState<DayDetail | null>(null);

  const load = useCallback(async () => {
    const [c, f, s] = await Promise.all([
      lensRun('mental-health', 'mood-calendar', { year }),
      lensRun('mental-health', 'factor-correlations', { minSamples: 2 }),
      lensRun('mental-health', 'sleep-vs-mood', {}),
    ]);
    if (c.data?.ok === false) { setError(c.data?.error || 'Could not load your patterns.'); setLoading(false); return; }
    setError(null);
    setCal(c.data?.result as Cal);
    setCorr((f.data?.result as CorrResult) || null);
    setSleep((s.data?.result as SleepResult) || null);
    setLoading(false);
  }, [year]);
  useEffect(() => { void load(); }, [load]);

  const byDate = useMemo(() => new Map((cal?.days || []).map((d) => [d.date, d])), [cal]);

  async function pick(date: string) {
    setPicked(date); setDetail(null);
    const r = await lensRun('mental-health', 'mood-day', { date });
    if (r.data?.ok !== false) setDetail(r.data?.result as DayDetail);
  }
  function shift(by: number) {
    let m = month + by, y = year;
    if (m < 0) { m = 11; y -= 1; } else if (m > 11) { m = 0; y += 1; }
    setMonth(m); setYear(y); setPicked(null); setDetail(null);
  }

  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)];

  if (loading) return <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>;
  if (error) return <p role="alert" className="text-sm text-red-300">{error}</p>;

  const logged = cal?.loggedDays ?? 0;
  const enough = logged >= MIN_CHECKINS;
  const nowIsLatest = year === now.getUTCFullYear() && month === now.getUTCMonth();

  return (
    <section aria-label="Patterns" className="space-y-6">
      <div className="w-full">
        <div className="flex items-center justify-between mb-2">
          <button aria-label="Previous month" onClick={() => shift(-1)} className="min-w-[44px] min-h-[44px] grid place-items-center"><ChevronLeft className="w-5 h-5" /></button>
          <h3 className="text-lg font-semibold">{NAMES[month]} {year}</h3>
          <button aria-label="Next month" disabled={nowIsLatest} onClick={() => shift(1)} className="min-w-[44px] min-h-[44px] grid place-items-center disabled:opacity-30"><ChevronRight className="w-5 h-5" /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs opacity-70 mb-1">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`${NAMES[month]} ${year}`}>
          {cells.map((d, i) => {
            if (!d) return <span key={`b${i}`} />;
            const cell = byDate.get(d);
            const n = Number(d.slice(8));
            const word = cell ? WORD[Math.round(cell.mood)] : 'no check-in';
            return (
              <button key={d} role="gridcell" aria-label={`${NAMES[month]} ${n}: ${word}`} aria-pressed={picked === d} onClick={() => pick(d)}
                className={`aspect-square min-h-[44px] rounded-lg text-sm border ${picked === d ? 'border-white' : 'border-white/10'}`}
                style={{ backgroundColor: cell ? COLOR[Math.max(1, Math.min(5, Math.round(cell.mood)))] : undefined }}>
                {n}
              </button>
            );
          })}
        </div>
        <p className="text-xs opacity-70 mt-2">Colour is that day&apos;s average mood: red Awful, orange Bad, yellow Okay, green Good, teal Great. Tap a day to see it.</p>
      </div>

      {picked && (
        <div className="rounded-lg border border-white/20 p-4 space-y-2 text-sm" aria-live="polite">
          <h4 className="font-semibold">{picked}</h4>
          {!detail ? <Loader2 className="w-4 h-4 animate-spin" /> : (
            <>
              {detail.checkins.length === 0 && detail.sleep.length === 0 && detail.sits.length === 0 && <p className="opacity-80">Nothing recorded this day.</p>}
              {detail.checkins.map((c) => (
                <p key={c.id}><strong>{WORD[c.mood]}</strong>{c.feelings.length ? ` · ${c.feelings.join(', ')}` : ''}{c.factors.length ? ` · ${c.factors.join(', ')}` : ''}{c.note ? ` — “${c.note}”` : ''}</p>
              ))}
              {detail.sleep.map((s, i) => <p key={i}>Slept {s.hoursSlept} h (quality {s.quality} of 5).</p>)}
              {detail.sits.map((s, i) => <p key={i}>Practised: {s.type.replace('_', ' ')}, {s.durationMin} min.</p>)}
            </>
          )}
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-lg font-semibold">What goes with your better and worse days</h3>
        {!enough ? (
          <p className="text-sm opacity-80">Patterns appear after {MIN_CHECKINS} check-ins. You have {logged}. One a day is plenty.</p>
        ) : corr?.tooFewDays ? (
          <p className="text-sm opacity-80">Too few days to tell yet — {corr.daysCovered} of {corr.minDays} days with a tagged check-in.</p>
        ) : (corr?.correlations.length ?? 0) === 0 ? (
          <p className="text-sm opacity-80">No clear pattern yet. Tag what was part of your day when you check in.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">{corr!.correlations.map((c) => <li key={c.name}>{sentenceFor(c)}</li>)}</ul>
        )}
        {enough && sleep && (sleep.tooFewDays
          ? <p className="text-sm opacity-80">Sleep and mood: too few days to tell yet — {sleep.daysCovered} of {sleep.minDays ?? 10} days with both.</p>
          : sleep.delta == null
            ? <p className="text-sm opacity-80">Sleep and mood: all your nights are on one side of seven hours, so there is nothing to compare yet.</p>
            : <p className="text-sm">On days with 7+ hours of sleep your mood averaged {sleep.restedMood}; with less it averaged {sleep.shortMood} ({sleep.restedDays} and {sleep.shortDays} days).</p>)}
      </div>
    </section>
  );
}
