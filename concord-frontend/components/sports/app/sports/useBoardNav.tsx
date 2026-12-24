'use client';

/** Moving a sport's board by the day or by the week, and what the day or week on screen is called. */

import { useCallback, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { SeasonWeek } from '../types';
import { boardDay, shiftDay, todayLocal } from '../shared/time';
import type { SportInfo } from './leagues';

interface Shown { date: string | null; week?: number | null; weeks?: SeasonWeek[]; weekKey?: string | null }

/** `page` is the part of the address after the sport, such as "/picks". */
export function useBoardNav({ sport, league, date, week = null, shown, page = '' }: { sport: SportInfo; league: string; date: string | null; week?: string | null; shown: Shown | null; page?: string }) {
  const router = useRouter();
  const day = date || shown?.date || null;
  const byDay = sport.nav === 'day';
  const go = useCallback((extra: string) => router.push(`/lenses/sports/${sport.id}${page}?league=${league}${extra}`, { scroll: false }), [router, sport.id, page, league]);
  const goTo = useCallback((d: string | null) => go(d ? `&date=${d}` : ''), [go]);
  const goToWeek = useCallback((w: string | null) => go(w ? `&week=${w}` : ''), [go]);
  // The season's weeks come with each board; keep them so the picker stays put while the next one loads.
  const [season, setSeason] = useState<{ league: string; weeks: SeasonWeek[] }>({ league, weeks: [] });
  const fresh = shown?.weeks;
  if (fresh?.length && (season.league !== league || season.weeks !== fresh)) setSeason({ league, weeks: fresh });
  const weeks = byDay || season.league !== league ? [] : season.weeks;
  const weekNow = week || shown?.weekKey || null;
  const weekAt = weeks.findIndex((w) => w.key === weekNow);

  let heading: string | null = null;
  if (byDay && day) heading = boardDay(day);
  else if (weekAt >= 0) heading = weeks[weekAt].label;
  else if (!byDay && shown?.week) heading = `Week ${shown.week}`;

  const controls: ReactNode = (
    <>
      {byDay && day && (
        <div className="flex items-center gap-1" role="group" aria-label="Choose a day">
          <button type="button" className="sb-icon" aria-label="Day before" onClick={() => goTo(shiftDay(day, -1))}><ChevronLeft size={20} aria-hidden /></button>
          <input type="date" className="sb-input" aria-label="Go to a date" value={day} onChange={(e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) goTo(e.target.value); }} />
          <button type="button" className="sb-icon" aria-label="Day after" onClick={() => goTo(shiftDay(day, 1))}><ChevronRight size={20} aria-hidden /></button>
          {date && date !== todayLocal() && <button type="button" className="sb-button" onClick={() => goTo(todayLocal())}>Today</button>}
        </div>
      )}
      {weeks.length > 0 && (
        <div className="flex min-w-0 max-w-full items-center gap-1" role="group" aria-label="Choose a week">
          <button type="button" className="sb-icon" aria-label="Week before" disabled={weekAt < 1} onClick={() => goToWeek(weeks[weekAt - 1].key)}><ChevronLeft size={20} aria-hidden /></button>
          <select className="sb-input flex-1" aria-label="Go to a week" value={weekAt >= 0 ? weekNow! : ''} onChange={(e) => goToWeek(e.target.value)}>
            {weekAt < 0 && <option value="" disabled>Pick a week</option>}
            {[...new Set(weeks.map((w) => w.part))].map((part) => (
              <optgroup key={part || 'season'} label={part || 'Season'}>
                {weeks.filter((w) => w.part === part).map((w) => <option key={w.key} value={w.key}>{w.label}{w.dates ? `, ${w.dates}` : ''}</option>)}
              </optgroup>
            ))}
          </select>
          <button type="button" className="sb-icon" aria-label="Week after" disabled={weekAt < 0 || weekAt === weeks.length - 1} onClick={() => goToWeek(weeks[weekAt + 1].key)}><ChevronRight size={20} aria-hidden /></button>
          {week && <button type="button" className="sb-button" onClick={() => goToWeek(null)}>This week</button>}
        </div>
      )}
    </>
  );
  return { byDay, day, heading, controls, goTo };
}
