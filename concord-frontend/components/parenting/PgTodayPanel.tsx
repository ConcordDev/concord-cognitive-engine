'use client';

/**
 * PgTodayPanel — one-touch logging for feeds, diapers and medicine plus
 * the merged day timeline.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Milk, Baby, Pill, Activity, Clock } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/ui';

interface Dash {
  feedsToday: number; sleepMinToday: number; diapersToday: number;
  lastFeed: { kind: string; at: string } | null;
}
interface TimelineEvent { type: string; at: string; label: string }

const TYPE_ICON: Record<string, typeof Milk> = {
  feed: Milk, sleep: Clock, diaper: Baby, medicine: Pill, activity: Activity,
};
const TYPE_COLOR: Record<string, string> = {
  feed: 'text-sky-400', sleep: 'text-indigo-400', diaper: 'text-[#8A5A00]',
  medicine: 'text-emerald-400', activity: 'text-rose-400',
};

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function PgTodayPanel({ childId }: { childId: string }) {
  const [dash, setDash] = useState<Dash | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bottleMl, setBottleMl] = useState('');
  const [nurseMin, setNurseMin] = useState('');
  const [medName, setMedName] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    const [d, t] = await Promise.all([
      lensRun('parenting', 'parenting-dashboard', { childId }),
      lensRun('parenting', 'day-timeline', { childId }),
    ]);
    if (d.data?.ok === false || t.data?.ok === false) {
      setLoadError(d.data?.error || t.data?.error || 'Could not load today’s log.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setDash((d.data?.result as Dash | null) || null);
    setEvents(t.data?.result?.events || []);
    setLoading(false);
  }, [childId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const logFeed = async (kind: string, extra: Record<string, unknown>) => {
    await lensRun('parenting', 'feed-log', { childId, kind, ...extra });
    setBottleMl(''); setNurseMin('');
    await refresh();
  };
  const logDiaper = async (kind: string) => {
    await lensRun('parenting', 'diaper-log', { childId, kind });
    await refresh();
  };
  const logMed = async () => {
    if (!medName.trim()) return;
    await lensRun('parenting', 'medicine-log', { childId, name: medName.trim() });
    setMedName('');
    await refresh();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-[#4F5A54]"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }
  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-4">
      {dash && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <Stat label="Feeds today" value={dash.feedsToday} />
          <Stat label="Sleep today" value={`${Math.floor(dash.sleepMinToday / 60)}h ${dash.sleepMinToday % 60}m`} />
          <Stat label="Diapers today" value={dash.diapersToday} />
        </div>
      )}

      {/* Quick log */}
      <section className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-xl p-3 space-y-2.5">
        <h3 className="text-xs font-semibold text-[#1C1C1A]">Quick log</h3>
        <div className="flex items-center gap-2">
          <input placeholder="Bottle ml" inputMode="numeric" value={bottleMl} onChange={(e) => setBottleMl(e.target.value)}
            className="w-20 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
          <button type="button" onClick={() => logFeed('bottle', { amountMl: Number(bottleMl) || 0 })}
            className="px-2.5 py-1.5 text-xs bg-sky-600 hover:bg-sky-500 text-white rounded-lg">Bottle</button>
          <input placeholder="Nurse min" inputMode="numeric" value={nurseMin} onChange={(e) => setNurseMin(e.target.value)}
            className="w-20 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
          <button type="button" onClick={() => logFeed('nursing', { side: 'both', durationMin: Number(nurseMin) || 0 })}
            className="px-2.5 py-1.5 text-xs bg-sky-600 hover:bg-sky-500 text-white rounded-lg">Nurse</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => logDiaper('wet')}
            className="px-2.5 py-1.5 text-xs bg-[#C8321F] hover:bg-[#C8321F] text-white rounded-lg">Wet diaper</button>
          <button type="button" onClick={() => logDiaper('dirty')}
            className="px-2.5 py-1.5 text-xs bg-[#C8321F] hover:bg-[#F6E7C6] text-white rounded-lg">Dirty diaper</button>
          <button type="button" onClick={() => logDiaper('mixed')}
            className="px-2.5 py-1.5 text-xs bg-[#F6E7C6] hover:bg-[#C8321F] text-white rounded-lg">Mixed</button>
        </div>
        <div className="flex items-center gap-2">
          <input placeholder="Medicine name" value={medName} onChange={(e) => setMedName(e.target.value)}
            className="flex-1 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
          <button type="button" onClick={logMed}
            className="px-2.5 py-1.5 text-xs bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg">Log medicine</button>
        </div>
      </section>

      {/* Timeline */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-[#1C1C1A] mb-2">
          <Clock className="w-3.5 h-3.5 text-rose-400" /> Today's timeline
        </h3>
        {events.length === 0 ? (
          <p className="text-[11px] text-[#4F5A54] italic py-6 text-center">Nothing logged yet today.</p>
        ) : (
          <ul className="space-y-1">
            {events.map((e, i) => {
              const Icon = TYPE_ICON[e.type] || Clock;
              return (
                <li key={i} className="flex items-center gap-2 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-3 py-1.5">
                  <Icon className={`w-3.5 h-3.5 ${TYPE_COLOR[e.type] || 'text-[#4F5A54]'}`} />
                  <span className="text-xs text-[#1C1C1A] capitalize flex-1">{e.type} · {e.label}</span>
                  <span className="text-[10px] text-[#4F5A54] font-mono">{timeOf(e.at)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-xl p-3 text-center">
      <p className="text-lg font-bold text-[#1C1C1A]">{value}</p>
      <p className="text-[10px] text-[#4F5A54] uppercase tracking-wide">{label}</p>
    </div>
  );
}
