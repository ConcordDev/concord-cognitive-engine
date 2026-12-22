'use client';

/**
 * PatternsPanel — your month, one tap per day, and plain sentences about what
 * goes with better and worse days. It says "too few days to tell yet" until
 * there are ten days of data, and says nothing at all until seven check-ins.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import './ridge/ridge.css';

interface CalDay { date: string; mood: number; count: number }
interface Cal { days: CalDay[]; loggedDays: number }
interface DayDetail { date: string; checkins: { id: string; mood: number; label: string | null; feelings: string[]; factors: string[]; note: string | null }[]; sleep: { hoursSlept: number; quality: number | null }[]; sits: { type: string; durationMin: number }[] }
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

  // Real points only: one per day with a check-in, x by day of month, y by that day's mood (1..5).
  const ridge = useMemo(() => {
    const pre = `${year}-${String(month + 1).padStart(2, '0')}-`;
    const dim = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return (cal?.days || []).filter((d) => d.date.startsWith(pre)).sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ x: Math.round(((Number(d.date.slice(8)) - 1) / Math.max(1, dim - 1)) * 292 + 4), y: Math.round(92 - ((Math.max(1, Math.min(5, d.mood)) - 1) / 4) * 80) }));
  }, [cal, year, month]);
  const ridgeLine = ridge.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const ridgeFill = ridge.length ? `${ridgeLine} L${ridge[ridge.length - 1].x} 100 L${ridge[0].x} 100 Z` : '';

  if (loading) return <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>;
  if (error) return <p role="alert" className="text-sm text-red-300">{error}</p>;

  const logged = cal?.loggedDays ?? 0;
  const enough = logged >= MIN_CHECKINS;
  const nowIsLatest = year === now.getUTCFullYear() && month === now.getUTCMonth();

  return (
    <section aria-label="Patterns" className="space-y-6">
      <div className="rg">
        <div className="rg-head">
          <button aria-label="Previous month" onClick={() => shift(-1)} className="rg-nav"><ChevronLeft className="w-5 h-5" /></button>
          <h3 className="rg-month">{NAMES[month]} {year}</h3>
          <button aria-label="Next month" disabled={nowIsLatest} onClick={() => shift(1)} className="rg-nav"><ChevronRight className="w-5 h-5" /></button>
        </div>
        {ridge.length >= 2 ? (
          <svg className="rg-line" viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={`Your mood across ${NAMES[month]}, one point for each day you checked in`}>
            <path className="rg-fill" d={ridgeFill} />
            <path className="rg-stroke" d={ridgeLine} vectorEffect="non-scaling-stroke" />
            {ridge.map((p) => <circle key={p.x} className="rg-pt" cx={p.x} cy={p.y} r="2.2" vectorEffect="non-scaling-stroke" />)}
          </svg>
        ) : <p className="rg-empty">{ridge.length === 1 ? 'One check-in this month — a ridge needs two.' : 'No check-ins this month yet.'}</p>}
        <div className="rg-dow">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}</div>
        <div className="rg-grid" role="grid" aria-label={`${NAMES[month]} ${year}`}>
          {cells.map((d, i) => {
            if (!d) return <span key={`b${i}`} />;
            const cell = byDate.get(d);
            const n = Number(d.slice(8));
            const word = cell ? WORD[Math.round(cell.mood)] : 'no check-in';
            return (
              <button key={d} role="gridcell" aria-label={`${NAMES[month]} ${n}: ${word}`} aria-pressed={picked === d} onClick={() => pick(d)}
                className="rg-day" data-has={cell ? '1' : '0'}
                style={{ backgroundColor: cell ? COLOR[Math.max(1, Math.min(5, Math.round(cell.mood)))] : undefined }}>
                {n}
              </button>
            );
          })}
        </div>
        <p className="rg-note">Colour is that day&apos;s average mood: red Awful, orange Bad, yellow Okay, green Good, teal Great. The ridge rises with better days. Tap a day to see it.</p>
      </div>

      {picked && (
        <div className="rg-detail space-y-2" aria-live="polite">
          <h4 className="font-semibold">{picked}</h4>
          {!detail ? <Loader2 className="w-4 h-4 animate-spin" /> : (
            <>
              {detail.checkins.length === 0 && detail.sleep.length === 0 && detail.sits.length === 0 && <p className="opacity-80">Nothing recorded this day.</p>}
              {detail.checkins.map((c) => (
                <p key={c.id}><strong>{WORD[c.mood]}</strong>{c.feelings.length ? ` · ${c.feelings.join(', ')}` : ''}{c.factors.length ? ` · ${c.factors.join(', ')}` : ''}{c.note ? ` — “${c.note}”` : ''}</p>
              ))}
              {detail.sleep.map((s, i) => <p key={i}>Slept {s.hoursSlept} h{s.quality == null ? '' : ` (quality ${s.quality} of 5)`}.</p>)}
              {detail.sits.map((s, i) => <p key={i}>Practised: {s.type.replace('_', ' ')}, {s.durationMin} min.</p>)}
            </>
          )}
        </div>
      )}

      <div className="rg-learn space-y-2">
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
