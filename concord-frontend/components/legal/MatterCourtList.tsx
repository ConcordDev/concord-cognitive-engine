'use client';

/**
 * MatterCourtList — the one list of cases (Legal dossier step 11, issue 17): every matter that has
 * court details, read from the matter itself, with its next dated event. There is no second list to
 * keep in sync; change a court or case number on the matter and it changes here.
 */
import { useEffect, useState } from 'react';
import { Gavel } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { setOpenMatter, useLegalDataVersion } from '@/components/legal/chambers/matterContext';

interface MatterRow { id: string; name: string; status: string; court?: string; caseNumber?: string; jurisdiction?: string; statuteOfLimitations?: string | null }
interface EventRow { id: string; matterId: string | null; title: string; date: string }

export function MatterCourtList({ onOpenMatter }: { onOpenMatter?: () => void }) {
  const [matters, setMatters] = useState<MatterRow[] | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const version = useLegalDataVersion();

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      lensRun({ domain: 'legal', action: 'matters-list', input: {} }),
      lensRun({ domain: 'legal', action: 'calendar-list', input: {} }),
    ]).then(([m, e]) => {
      if (cancelled) return;
      setMatters((m.data?.result?.matters || []) as MatterRow[]);
      setEvents((e.data?.result?.events || []) as EventRow[]);
    }).catch(() => { if (!cancelled) setMatters([]); });
    return () => { cancelled = true; };
  }, [version]);

  const today = new Date().toISOString().slice(0, 10);
  const rows = (matters || []).filter((m) => m.court || m.caseNumber);
  const next = (id: string) => events.filter((e) => e.matterId === id && e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];

  return (
    <div className="rounded-lg border border-[var(--ch-foolscap)] bg-lattice-surface" aria-label="Cases">
      <header className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
        <Gavel className="h-4 w-4 text-amber-400" />
        <span className="text-sm font-semibold text-gray-200">Cases</span>
        <span className="text-[10px] text-gray-400">{rows.length}</span>
        <span className="ml-auto text-[10px] text-gray-400">Court details come from each matter</span>
      </header>
      {matters === null ? (
        <p className="px-4 py-6 text-center text-xs text-gray-400">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-gray-400">
          No matter has a court or case number yet. Add them when you open or edit a matter in the Matters room, and the case shows up here.
        </p>
      ) : (
        <ul className="divide-y divide-white/5">
          {rows.map((m) => {
            const ev = next(m.id);
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-xs text-gray-200">
                <button type="button" onClick={() => { setOpenMatter(m.id); onOpenMatter?.(); }} className="font-semibold text-white hover:underline">{m.name}</button>
                <span className="text-gray-400">{[m.court, m.caseNumber && `No. ${m.caseNumber}`, m.jurisdiction].filter(Boolean).join(' · ')}</span>
                <span className="ml-auto text-gray-300">{ev ? `Next: ${ev.title}, ${ev.date}` : 'No upcoming date'}</span>
                {m.statuteOfLimitations && <span className="text-amber-300">Limitations: {m.statuteOfLimitations}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
