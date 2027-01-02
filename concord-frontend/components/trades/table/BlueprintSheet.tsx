'use client';

import { useEffect, useState } from 'react';
import { tradesAct } from '@/lib/trades/act';
import css from './table.module.css';
import type { Quote } from './work';

interface Drawing { path: string; width: number; height: number; pins: { desc: string; at: [number, number][] }[]; changed: boolean; partial: boolean }
const PAD = 40, TALLEST = 430;
/** Places on the sample plan, in percent. Longer quotes fill in between. */
const SPOTS = [[24, 80], [58, 78], [58, 58], [54, 29], [83, 27], [20, 46], [58, 95], [88, 70], [38, 46], [76, 50], [38, 64], [74, 88]];

/** Where each quoted part's pin goes, in percent. A part used several times is pinned where there is most room. */
function partSpots(lines: Quote['lineItems'], d: Drawing | null | undefined) {
  const taken: number[][] = [];
  const room = (at: number[]) => Math.min(Infinity, ...taken.map((t) => Math.hypot(t[0] - at[0], t[1] - at[1])));
  return lines.map((l) => {
    const places = d?.pins.find((p) => p.desc === l.desc)?.at.map(([x, y]) => [((x + PAD) / (d.width + 2 * PAD)) * 100, ((y + PAD) / (d.height + 2 * PAD)) * 100]);
    if (!places?.length) return null;
    const best = places.reduce((a, b) => (room(b) > room(a) ? b : a));
    taken.push(best);
    return best;
  });
}

/** The sheet: the quote's own ConKay design when it has one, with a pin on each quoted part. */
export function BlueprintSheet({ quote, pin, onPin }: { quote: Quote | null; pin: number | null; onPin: (n: number | null) => void }) {
  const [drawn, setDrawn] = useState<{ id: string; drawing: Drawing | null; error?: string } | null>(null);
  const designed = quote?.design ? quote.id : null;
  // Read again whenever the quote or its job is saved: the agreed design may have moved on.
  useEffect(() => {
    if (!designed) return;
    let live = true;
    tradesAct<{ drawing: Drawing }>('quote-drawing', { quoteId: designed })
      .then((r) => { if (live) setDrawn({ id: designed, drawing: r.drawing }); })
      .catch((e) => { if (live) setDrawn({ id: designed, drawing: null, error: e instanceof Error ? e.message : 'The drawing did not load.' }); });
    return () => { live = false; };
  }, [designed, quote]);

  const now = drawn && drawn.id === designed ? drawn : null, d = now?.drawing;
  const lines = quote?.lineItems ?? [];
  const spots = designed ? partSpots(lines, d) : lines.map((_, i) => SPOTS[i] ?? [12 + ((i * 37) % 76), 24 + ((i * 53) % 66)]);
  const caption = !quote ? 'No drawing yet. Write a quote and each line gets a pin here.'
    : !designed ? 'No drawing for this job yet. Quote a ConKay design to see it here.'
      : now?.error ? now.error : !d ? 'Opening the drawing…'
        : `${d.changed ? 'The design has changed since the customer’s version. This is how it looks now.' : `Your ConKay design, ${quote.design!.name}.`}${d.partial ? ' Some fine lines are left out.' : ''}`;
  const w = d ? d.width + 2 * PAD : 600, h = d ? d.height + 2 * PAD : 430;

  return (
    <section aria-label="Blueprint" className={css.sheet}>
      <header><h2>{quote?.title ?? 'The drawing'}</h2><p role="status">{caption}</p></header>
      {!designed || d ? (
        <div className={css.plan} style={{ width: `min(calc(100% - 32px), ${Math.round((TALLEST * w) / h)}px)`, aspectRatio: `${w} / ${h}` }}>
          {d ? <svg viewBox={`${-PAD} ${-PAD} ${w} ${h}`} role="img" aria-label={`Drawing of ${quote!.design!.name}`}><path className={css.lines} d={d.path} /></svg> : <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className={css.lines} />}
          {spots.map((at, i) => (at ? (
            <button key={i} type="button" className={css.pin} style={{ left: `${at[0]}%`, top: `${at[1]}%` }} aria-pressed={pin === i} aria-label={`Pin ${i + 1}: ${lines[i].desc}`} title={lines[i].desc} onClick={() => onPin(pin === i ? null : i)}>
              <span>{i + 1}</span>
            </button>
          ) : null))}
        </div>
      ) : <div style={{ minHeight: 260 }} />}
      {quote?.status === 'accepted' ? <div className={css.stamp} role="img" aria-label="Approved by the customer">APPROVED</div> : null}
    </section>
  );
}
