'use client';

/**
 * The Cairn scene: the whole Today place. A still tarn at the edge of a
 * mountain, mist, and one cairn built from the days you showed up in the last
 * 30. One stone per day, oldest at the bottom; a stone is tinted by that
 * day's check-in mood (grey when the day was practice or sleep with no
 * check-in) and is never added by anything the server has not confirmed. It
 * only grows or stays: a quiet week takes nothing away and there is no streak
 * to lose. The sky follows the clock; nothing else here moves except when you
 * set a stone.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export interface CairnDay { date: string; showedUp: boolean; kinds: string[]; mood: number | null }

const MOOD_WORD: Record<number, string> = { 1: 'awful', 2: 'bad', 3: 'okay', 4: 'good', 5: 'great' };
const KIND_WORD: Record<string, string> = { checkin: 'a check-in', practice: 'a sit', sleep: 'sleep logged', gratitude: 'gratitude', breathing: 'breathing' };

/** Stable pseudo-random 0..1 from a string, so a stone keeps its shape between visits. */
function hash01(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

/** Mood to stone colour: cool slate for low days, sage for the middle, warm sand for good ones. */
export function stoneTone(mood: number | null): [string, string] {
  if (mood == null) return ['#8a948f', '#5f6965'];
  const t = Math.max(1, Math.min(5, mood));
  if (t < 2.5) return ['#7f8fa0', '#4f5c6b'];
  if (t < 3.5) return ['#9db0a2', '#65786b'];
  if (t < 4.5) return ['#cdb690', '#8f7a55'];
  return ['#efc9a0', '#b38660'];
}

function timeOfDay(h: number): 'dawn' | 'day' | 'dusk' | 'night' {
  if (h >= 5 && h < 9) return 'dawn';
  if (h >= 9 && h < 17) return 'day';
  if (h >= 17 && h < 21) return 'dusk';
  return 'night';
}
const GREETING = { dawn: 'Good morning.', day: 'Good afternoon.', dusk: 'Good evening.', night: 'Still up.' } as const;

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function CairnScene({ refreshKey = 0 }: { refreshKey?: number }) {
  const [days, setDays] = useState<CairnDay[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [settle, setSettle] = useState<string | null>(null);
  const prev = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await lensRun('mental-health', 'wellness-dashboard', {});
      if (!live) return;
      const list = (r.data?.result as { recentDays?: CairnDay[] } | undefined)?.recentDays;
      if (r.data?.ok === false || !Array.isArray(list)) { setDays(null); return; }
      const shown = list.filter((d) => d.showedUp);
      if (prev.current != null && shown.length > prev.current) setSettle(shown[shown.length - 1].date); // a stone was just set
      prev.current = shown.length;
      setDays(list);
    })();
    return () => { live = false; };
  }, [refreshKey]);

  const now = new Date();
  const tod = timeOfDay(now.getHours());
  const stones = useMemo(() => {
    const shown = (days || []).filter((d) => d.showedUp);
    const n = shown.length;
    const h = Math.max(9, Math.min(24, 292 / Math.max(n, 1)));
    let top = 338;
    return shown.map((d, i) => {
      const t = n > 1 ? i / (n - 1) : 0;
      const w = (176 - 112 * t) * (0.9 + 0.2 * hash01(d.date, 1));
      const x = 150 + (hash01(d.date, 2) - 0.5) * 16 * (1 - 0.4 * t);
      const hh = h * (0.9 + 0.2 * hash01(d.date, 3));
      top -= hh - 2;
      return { ...d, w, x, h: hh, y: top, tilt: (hash01(d.date, 4) - 0.5) * 3 };
    });
  }, [days]);

  if (days == null) return null;
  const count = stones.length;
  const sel = picked ? stones.find((s) => s.date === picked) : null;

  const stonesSvg = (live: boolean) => (
    <svg viewBox="0 0 300 360" className="cs-svg" aria-hidden={live ? undefined : true}>
      <defs>
        {stones.map((s) => { const [a, b] = stoneTone(s.mood); return (
          <linearGradient key={s.date} id={`st-${s.date}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient>
        ); })}
      </defs>
      {count === 0 && <ellipse cx="150" cy="332" rx="70" ry="9" className="cs-wait" />}
      {stones.map((s, i) => (
        <g key={s.date} className="cs-stone" data-settle={live && settle === s.date}
           {...(live ? {
             tabIndex: 0, role: 'button',
             'aria-label': `${fmtDate(s.date)}${s.mood != null ? `, felt ${MOOD_WORD[Math.round(s.mood)]}` : ''}`,
             onClick: () => setPicked(picked === s.date ? null : s.date),
             onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(picked === s.date ? null : s.date); } },
           } : {})}
           transform={`rotate(${s.tilt} ${s.x} ${s.y + s.h / 2})`}>
          <rect x={s.x - s.w / 2} y={s.y} width={s.w} height={s.h} rx={s.h / 2} fill={`url(#st-${s.date})`} />
          <rect x={s.x - s.w / 2 + s.h * 0.4} y={s.y + 1.4} width={s.w - s.h * 0.8} height={Math.max(1.4, s.h * 0.16)} rx="1" fill="#fff" opacity="0.22" />
          {(live && (picked === s.date || i === stones.length - 1)) && <rect x={s.x - s.w / 2 - 2} y={s.y - 2} width={s.w + 4} height={s.h + 4} rx={s.h / 2 + 2} className="cs-ring" data-today={i === stones.length - 1 && s.date === now.toISOString().slice(0, 10)} />}
        </g>
      ))}
    </svg>
  );

  return (
    <section className="cs" data-tod={tod} aria-label="Your cairn" data-testid="cairn">
      <div className="cs-sky" aria-hidden="true" />
      <div className="cs-stars" aria-hidden="true" />
      <svg className="cs-mtn" viewBox="0 0 1200 260" preserveAspectRatio="none" aria-hidden="true">
        <path className="cs-mtn-far" d="M0 260V150l120-60 90 40 140-80 130 90 120-50 150 70 110-60 140 80 100-40V260z" />
        <path className="cs-mtn-near" d="M0 260V190l150-50 120 40 170-70 140 80 150-60 140 70 130-40 200 50V260z" />
      </svg>
      <div className="cs-mist cs-mist-a" aria-hidden="true" />
      <div className="cs-mist cs-mist-b" aria-hidden="true" />
      <div className="cs-water" aria-hidden="true">
        <div className="cs-reflect">{stonesSvg(false)}</div>
      </div>
      <div className="cs-cairn">{stonesSvg(true)}</div>
      <div className="cs-words">
        <p className="cs-kicker">Your cairn</p>
        <h2 className="cs-hello">{GREETING[tod]}</h2>
        <p className="cs-sub" aria-live="polite">
          {sel
            ? <><span className="font-mono">{fmtDate(sel.date)}</span> · {sel.mood != null ? `felt ${MOOD_WORD[Math.round(sel.mood)]}` : 'no check-in'} · {sel.kinds.map((k) => KIND_WORD[k] || k).join(', ')}</>
            : count === 0
              ? 'Nothing here yet. Your first check-in sets the first stone.'
              : <><span className="font-mono">{count}</span> {count === 1 ? 'day' : 'days'} you showed up, in the last 30. Tap a stone to see its day.</>}
        </p>
      </div>
    </section>
  );
}

export default CairnScene;
