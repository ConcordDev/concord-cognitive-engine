'use client';
/** The core in its tray: one layer per year, newest on top, a bubble of trapped air for every record. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { counted, day, num, sum, thisYear, today, tonnes, yearOf, type Activity } from './data';
import { hash, pack, scaleFor, yearFraction, type Dot } from './pack';
import s from './ice.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LEFT = 74, RIGHT = 38, TOP = 26, FOOT = 30;

export function coreYears(activities: Activity[], selected: string) {
  const now = Number(thisYear()), have = [now, now - 1, Number(selected), ...activities.map((a) => Number(yearOf(a)))].filter((y) => y > 1989 && y <= now);
  const from = Math.min(...have);
  return Array.from({ length: now - from + 1 }, (_, i) => String(now - i));
}

export function Core({ activities, year, onYear, chosen, onChoose, fresh }: {
  activities: Activity[]; year: string; onYear: (y: string) => void; chosen: string | null; onChoose: (id: string) => void; fresh: string | null;
}) {
  const box = useRef<HTMLDivElement>(null), id = useId().replace(/[^\w-]/g, '');
  const [size, setSize] = useState({ w: 400, h: 640 });
  useEffect(() => {
    const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => { const { width, height } = e.contentRect; if (width > 0) setSize({ w: Math.round(width), h: Math.round(height) }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const { layers, w, height } = useMemo(() => {
    const w = Math.max(160, Math.min(320, size.w - LEFT - RIGHT)), years = coreYears(activities, year);
    const rows = years.map((y) => { const all = activities.filter((a) => yearOf(a) === y); return { y, all, gross: sum(all.filter(counted), (a) => a.co2eTonnes), h: all.length || y === year ? 196 : 62 }; });
    const spare = size.h - TOP - FOOT - 8 - sum(rows, (r) => r.h), full = rows.filter((r) => r.h > 62), parts = sum(full, (r) => (r.y === year ? 2 : 1));
    if (spare > 0) for (const r of full) r.h += Math.floor((spare * (r.y === year ? 2 : 1)) / parts);
    const dots = rows.map((r) => r.all.map((a): Dot => ({ id: a.id, date: a.date, t: a.co2eTonnes })));
    const k = scaleFor(rows.map((r, i) => ({ dots: dots[i], h: r.h })), w);
    const layers = rows.map((r, i) => { const top = TOP + sum(rows.slice(0, i), (x) => x.h); return { ...r, top, placed: pack(dots[i], w, r.h, k), byId: new Map(r.all.map((a) => [a.id, a])) }; });
    return { layers, w, height: TOP + sum(rows, (r) => r.h) + FOOT };
  }, [activities, size.h, size.w, year]);

  const x0 = LEFT, x1 = LEFT + w, bottom = height - FOOT, full = LEFT + w + RIGHT;
  return (
    <div ref={box} className={s.bay}>
      <svg className={s.core} width={full} height={height} viewBox={`0 0 ${full} ${height}`} role="group" aria-label="Ice core: one layer per year, one bubble per record">
        <defs>
          <linearGradient id={`${id}ice`}><stop offset="0" stopColor="#7fa3b8" /><stop offset=".09" stopColor="#b4cfdd" /><stop offset=".32" stopColor="#eef7fb" /><stop offset=".62" stopColor="#d5e7f0" /><stop offset=".92" stopColor="#a3c1d2" /><stop offset="1" stopColor="#6f94aa" /></linearGradient>
          <linearGradient id={`${id}rail`}><stop offset="0" stopColor="#76858f" /><stop offset=".35" stopColor="#eef2f4" /><stop offset="1" stopColor="#8e9ea8" /></linearGradient>
          <linearGradient id={`${id}deep`} x2="0" y2="1"><stop offset="0" stopColor="#5f8aa3" stopOpacity="0" /><stop offset="1" stopColor="#3f6b86" stopOpacity=".34" /></linearGradient>
          <filter id={`${id}grain`} x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".035 .011" numOctaves="3" seed="7" /><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 2.6 0 0 -1.25" /></filter>
          {[['1', '#6f95ad', '#2f566f', '#1c3b50'], ['2', '#cfe3ed', '#86aec5', '#5d88a2'], ['3', '#ffffff', '#f0f7fa', '#c3d9e4']].map(([n, a, b, c]) => (
            <radialGradient key={n} id={`${id}s${n}`} cx=".36" cy=".3" r=".78"><stop offset="0" stopColor={a} /><stop offset=".5" stopColor={b} /><stop offset="1" stopColor={c} /></radialGradient>
          ))}
          <clipPath id={`${id}cut`}><path d={`M${x0} ${TOP + 6}q${w * 0.2} -9 ${w * 0.46} -4t${w * 0.54} 3V${bottom - 5}l${-w * 0.17} 7 ${-w * 0.2} -9 ${-w * 0.26} 8 ${-w * 0.2} -6 ${-w * 0.17} 4Z`} /></clipPath>
        </defs>

        <rect x={x0 - 11} y={8} width={w + 22} height={height - 16} rx="3" fill="#101c25" />
        <g clipPath={`url(#${id}cut)`}>
          <rect x={x0} y={TOP - 10} width={w} height={bottom - TOP + 20} fill={`url(#${id}ice)`} />
          <rect x={x0} y={TOP - 10} width={w} height={bottom - TOP + 20} filter={`url(#${id}grain)`} opacity=".55" />
          <rect x={x0} y={TOP - 10} width={w} height={bottom - TOP + 20} fill={`url(#${id}deep)`} />
          {layers.map((l) => Array.from({ length: Math.round(l.h / 9) }, (_, i) => {
            const u = hash(`${l.y}${i}`), v = hash(`${i}${l.y}`);
            return <line key={`${l.y}${i}`} x1={x0} x2={x1} y1={l.top + v * l.h} y2={l.top + v * l.h + (u - 0.5) * 5} stroke="#ffffff" strokeOpacity={0.08 + u * 0.22} strokeWidth={0.6 + u} />;
          }))}
        </g>

        {layers.map((l, li) => {
          const on = l.y === year, ahead = l.y === thisYear() ? (1 - yearFraction(today())) * l.h : 0, tall = l.h >= 190;
          return (
            <g key={l.y}>
              {ahead > 6 && <rect x={x0} y={l.top + (li ? 0 : 5)} width={w} height={ahead - (li ? 0 : 5)} fill="#f8fcfd" fillOpacity=".5" />}
              {li > 0 && <path d={`M${x0} ${l.top}q${w * 0.25} 5 ${w * 0.5} 1t${w * 0.5} -1`} fill="none" stroke="#43586a" strokeWidth="2.5" strokeOpacity=".75" />}
              <g role="button" tabIndex={0} aria-pressed={on} aria-label={`${l.y}, ${l.all.length ? `${tonnes(l.gross)} gross` : 'nothing logged'}`} className={s.yearTag}
                onClick={() => onYear(l.y)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onYear(l.y); } }}>
                <rect x="0" y={l.top + 4} width={LEFT - 14} height="46" rx="4" fill={on ? '#eef6fa' : 'transparent'} />
                <text x={LEFT - 21} y={l.top + 24} textAnchor="end" className={s.yearText} fill={on ? '#1d3140' : '#dbe7ee'}>{l.y}</text>
                <text x={LEFT - 21} y={l.top + 41} textAnchor="end" className={s.tagText} fill={on ? '#3f5869' : '#a9bdc9'}>{l.all.length ? `${num(l.gross, l.gross < 10 ? 2 : 1)} t` : 'empty'}</text>
              </g>
              <g aria-hidden>{MONTHS.map((m, i) => {
                const y = l.top + (1 - (i + 0.5) / 12) * l.h, edge = l.top + (1 - i / 12) * l.h;
                return <g key={m}>{(tall || i % 3 === 0) && <line x1={x1 + 11} x2={x1 + (i ? 16 : 20)} y1={edge} y2={edge} stroke="#8fa5b3" />}{(tall || (l.h > 100 && i % 3 === 1)) && <text x={x1 + 17} y={y + 4} className={s.tagText} fill="#a9bdc9">{l.h / 12 < 13 && i % 2 ? '' : m}</text>}</g>;
              })}</g>
              {l.all.length === 0 && l.h > 62 && <text x={x0 + w / 2} y={l.top + l.h / 2} textAnchor="middle" className={s.emptyText} fill="#1d3140">Nothing logged in {l.y}</text>}
              {[...l.placed].sort((a, b) => b.r - a.r).map((p) => {
                const a = l.byId.get(p.id)!, cx = x0 + p.x, cy = l.top + p.y, fixed = a.status === 'corrected', gone = a.status === 'void', name = a.label || a.factorKey;
                const say = `${name}, ${tonnes(a.co2eTonnes)}, ${day(a.date)}${fixed ? ', corrected, original kept' : gone ? ', void, not counted' : ''}`;
                return (
                  <g key={p.id} role="button" tabIndex={0} aria-label={say} aria-pressed={chosen === p.id} data-r={p.r} className={s.bubble} data-fresh={fresh === p.id || undefined}
                    onClick={() => onChoose(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChoose(p.id); } }}>
                    <title>{say}</title>
                    <circle cx={cx} cy={cy} r={Math.max(p.r, 11)} fill="transparent" />
                    {p.r < 4 && <circle cx={cx} cy={cy} r="5.5" fill="none" stroke="#1d3140" strokeOpacity=".45" />}
                    {fixed && <line x1={cx} x2={x1 + 9} y1={cy} y2={cy} stroke="#9a5a24" strokeWidth="2.5" />}
                    <circle cx={cx} cy={cy} r={p.r} fill={gone || fixed ? '#ffffff' : `url(#${id}s${a.scope})`} fillOpacity={gone || fixed ? 0.28 : 1} stroke={fixed ? '#9a5a24' : '#1d3f55'} strokeWidth={p.r < 5 ? 0.8 : 1.2} strokeDasharray={gone || fixed ? '3 3' : undefined} />
                    {p.r > 7 && !gone && !fixed && <ellipse cx={cx - p.r * 0.34} cy={cy - p.r * 0.45} rx={p.r * 0.24} ry={p.r * 0.13} fill="#ffffff" fillOpacity=".75" transform={`rotate(-32 ${cx - p.r * 0.34} ${cy - p.r * 0.45})`} />}
                    {fixed && <circle cx={cx} cy={cy} r="3" fill="#9a5a24" />}
                    {p.r > 25 && !gone && !fixed && <text x={cx} y={cy + 5} textAnchor="middle" className={s.dotText} fill={a.scope === 1 ? '#ffffff' : '#14293a'}>{num(a.co2eTonnes, 1)} t</text>}
                    {chosen === p.id && <circle cx={cx} cy={cy} r={Math.max(p.r, 5) + 4} fill="none" stroke="#14293a" strokeWidth="2.5" />}
                    {fresh === p.id && <circle cx={cx} cy={cy} r={Math.max(p.r, 5) + 3} className={s.frost} />}
                  </g>
                );
              })}
            </g>
          );
        })}

        {[x0 - 12, x1 + 2].map((x) => <rect key={x} x={x} y="4" width="10" height={height - 8} rx="2" fill={`url(#${id}rail)`} aria-hidden />)}
        <g aria-hidden>{Array.from({ length: Math.floor(height / 210) + 1 }, (_, i) => 18 + (i * (height - 36)) / Math.max(1, Math.floor(height / 210))).flatMap((y) => [x0 - 7, x1 + 7].map((x) => <g key={`${x}${y}`}><circle cx={x} cy={y} r="3.2" fill="#c8d3d9" stroke="#5f707b" /><line x1={x - 2} x2={x + 2} y1={y - 1.4} y2={y + 1.4} stroke="#5f707b" /></g>))}</g>
      </svg>
    </div>
  );
}
