'use client';

/** The training week as a card other apps can hold. Reads the same board as the Platform. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { far, lasted, run, type Board } from './platform/kit';

export function TrainingWeek() {
  const [b, setB] = useState<Board | null>(null), [why, setWhy] = useState(''), [n, setN] = useState(0);
  useEffect(() => { let on = true; run<Board>('floor-board').then((x) => { if (on) setB(x); }, (e: Error) => { if (on) setWhy(e.message); }); return () => { on = false; }; }, [n]);
  if (why) return <p role="alert" className="p-4 text-sm">{why} <button type="button" className="underline" onClick={() => { setWhy(''); setN(n + 1); }}>Try again</button></p>;
  if (!b) return <p role="status" className="p-4 text-sm opacity-70">Reading your week…</p>;
  const w = b.week, count = w.sessions + w.activities;
  return (
    <section aria-label="Training this week" className="space-y-3 p-4 text-sm">
      <h2 className="font-semibold">Training this week</h2>
      {count ? <dl className="flex flex-wrap gap-x-8 gap-y-3">{[['Sessions', count], ['Covered', far(w.km, b.settings.dist)], ['Time', lasted(w.minutes)]].map(([k, v]) => <div key={k}><dt className="opacity-70">{k}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd></div>)}</dl> : <p>Nothing logged yet this week.</p>}
      <p><b>{b.next.text}</b>{b.next.why && <span className="block opacity-70">{b.next.why}</span>}</p>
      <Link href="/lenses/fitness" className="underline">Open Fitness</Link>
    </section>
  );
}
