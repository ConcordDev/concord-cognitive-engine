'use client';

/** Every hole a player has played. Birdies are ringed and bogeys boxed, the way they're marked on paper. */

import { useSportEvent } from '../useSportBoard';
import type { Card, GolfEvent, GolfPage } from './types';

const MARKS: [test: (n: number) => boolean, kind: string, name: string][] = [
  [(n) => n <= -2, 'eagle', 'eagle or better'], [(n) => n === -1, 'birdie', 'birdie'], [(n) => n === 1, 'bogey', 'bogey'], [(n) => n >= 2, 'double', 'double bogey or worse'],
];
const sum = (list: (number | null)[]) => (list.some((v) => v != null) ? list.reduce<number>((a, b) => a + (b ?? 0), 0) : null);

function Hole({ strokes, toPar }: { strokes: number | null; toPar: number | null }) {
  if (strokes == null) return <span className="sb-muted" aria-label="Not played">·</span>;
  const mark = toPar == null ? null : MARKS.find(([test]) => test(toPar));
  return mark ? <span className={`sb-shot sb-${mark[1]}`}>{strokes}<span className="sr-only"> {mark[2]}</span></span> : <span className="sb-shot">{strokes}</span>;
}

function Nine({ cards, from, label }: { cards: Card[]; from: 0 | 9; label: string }) {
  const holes = Array.from({ length: 9 }, (_, i) => from + i);
  // Each round's par comes from its own card: some events use more than one course.
  const pars = cards.map((c) => holes.map((h) => (c.strokes[h] == null || c.toPar[h] == null ? null : c.strokes[h]! - c.toPar[h]!)));
  const par = holes.map((_, i) => { const seen = new Set(pars.map((p) => p[i]).filter((v) => v != null)); return seen.size === 1 ? [...seen][0] : null; });
  return (
    <table className="sb-cardtable">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr><th scope="col">Hole</th>{holes.map((h) => <th key={h} scope="col">{h + 1}</th>)}<th scope="col">{from ? 'In' : 'Out'}</th></tr>
        {par.every((p) => p != null) && <tr className="sb-parrow"><th scope="row">Par</th>{par.map((p, i) => <td key={i}>{p}</td>)}<td>{sum(par)}</td></tr>}
      </thead>
      <tbody>{cards.map((c) => (
        <tr key={c.round}><th scope="row"><abbr title={`Round ${c.round}`}>R{c.round}</abbr></th>{holes.map((h) => <td key={h}><Hole strokes={c.strokes[h]} toPar={c.toPar[h]} /></td>)}<td className="sb-num font-semibold">{sum(holes.map((h) => c.strokes[h])) ?? '–'}</td></tr>
      ))}</tbody>
    </table>
  );
}

export function Scorecard({ event, player }: { event: GolfEvent; player: string }) {
  const page = useSportEvent<GolfPage>(event.league, event.id);
  if (page.loading) return <p className="sb-muted" role="status">Loading scorecard</p>;
  const cards = page.data?.cards[player] || [];
  if (!cards.length) {
    return <p className="sb-muted">{!page.data || page.data.missing.length ? 'The scorecard didn’t load. Try again shortly.' : 'ESPN has no hole-by-hole scores for this player.'}</p>;
  }
  return (
    <div className="space-y-2">
      <div className="sb-cards"><Nine cards={cards} from={0} label="Holes 1 to 9" /><Nine cards={cards} from={9} label="Holes 10 to 18" /></div>
      <p className="sb-key sb-muted text-sm" aria-hidden>{MARKS.map(([, kind, name]) => <span key={kind}><span className={`sb-shot sb-${kind}`} />{name[0].toUpperCase() + name.slice(1)}</span>)}</p>
    </div>
  );
}
