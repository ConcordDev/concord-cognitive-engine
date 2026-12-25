import type { Table } from './kit';
import css from './pass.module.css';

// Seating, clearing and taking a table out of use fade in rather than snap.
const fade = ' transition-colors duration-500';

/** A table seen from above, with one chair for every seat. Lit and laid while people are sitting at it. */
export function TableArt({ table: t, small }: { table: Table; small?: boolean }) {
  const long = t.seats > 4; const shown = Math.min(t.seats, 12);
  const w = long ? 46 + Math.ceil((shown - 2) / 2) * 17 : 50; const box = w + 40;
  const seats = long
    ? [[-w / 2 - 9, 0], [w / 2 + 9, 0], ...Array.from({ length: shown - 2 }, (_, i) => { const top = i % 2 === 0; const row = top ? Math.ceil((shown - 2) / 2) : Math.floor((shown - 2) / 2); return [((Math.floor(i / 2) + 0.5) / row - 0.5) * (w - 8), top ? -34 : 34]; })]
    : Array.from({ length: shown }, (_, i) => { const a = (i / shown) * Math.PI * 2 - Math.PI / 2; return [Math.cos(a) * 34, Math.sin(a) * 34]; });
  return (
    <span className={css.table} data-state={t.status} data-small={small || undefined}>
      <svg viewBox={`${-box / 2} -48 ${box} 96`} aria-hidden>
        <ellipse className={css.shade} cx="0" cy="6" rx={w / 2 + 14} ry="40" />
        {seats.map(([x, y], i) => <g key={i}><circle className={css.chair} cx={x} cy={y} r="9" /><circle className={css.seat + fade} cx={x} cy={y - 1} r="6.5" /></g>)}
        {long ? <rect className={css.top + fade} x={-w / 2} y="-25" width={w} height="50" rx="7" /> : <circle className={css.top + fade} r="25" />}
        {long ? <rect className={css.sheen} x={-w / 2 + 3} y="-22" width={w - 6} height="16" rx="5" /> : <ellipse className={css.sheen} cx="-4" cy="-9" rx="16" ry="10" />}
        {t.status === 'occupied' && seats.map(([x, y], i) => <circle key={i} className={css.plate} cx={x * (long && i > 1 ? 1 : 0.5)} cy={y * 0.5} r="5" />)}
        <text y="6" textAnchor="middle">{t.label}</text>
      </svg>
      <span className="sr-only">Table {t.label}, seats {t.seats}, {t.status.replace(/-/g, ' ')}</span>
    </span>
  );
}
