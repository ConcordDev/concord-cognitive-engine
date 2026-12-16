'use client';

import { useCallback, useEffect, useState } from 'react';
import { Calendar, Plus, Loader2, Anchor, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { calendarDateKey } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';

interface Dock { id: string; name: string; facility: string; kind: string; status: string; hoursStart: string; hoursEnd: string }
interface Appt { id: string; dockId: string; dockName: string; date: string; startTime: string; durationMin: number; truckNumber: string; kind: 'pickup' | 'delivery'; status: string }

export function DockAppointmentsPanel({ onDataChanged }: { onDataChanged?: () => void } = {}) {
  const [docks, setDocks] = useState<Dock[]>([]);
  const [appts, setAppts] = useState<Appt[]>([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(() => calendarDateKey());
  const [dockForm, setDockForm] = useState({ name: '', facility: '', kind: 'loading' });
  const [aptForm, setAptForm] = useState({ dockId: '', startTime: '09:00', durationMin: '60', truckNumber: '', kind: 'delivery' as 'pickup' | 'delivery' });
  // FIX-logistics-009: find controls for the day's appointment list.
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'time' | 'dock'>('default');
  const visibleAppts = appts
    .filter(a => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [a.dockName, a.truckNumber, a.kind, a.status].some(x => (x || '').toLowerCase().includes(q));
    })
    .sort((a, b) => sortBy === 'time' ? a.startTime.localeCompare(b.startTime) : sortBy === 'dock' ? a.dockName.localeCompare(b.dockName) : 0);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [d, a] = await Promise.all([
        lensRun({ domain: 'logistics', action: 'docks-list', input: {} }),
        lensRun({ domain: 'logistics', action: 'dock-appointments-list', input: { date } }),
      ]);
      setDocks((d.data?.result?.docks || []) as Dock[]);
      setAppts((a.data?.result?.appointments || []) as Appt[]);
    } catch (e) { console.error('[Docks] failed', e); }
    finally { setLoading(false); }
  }, [date]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function addDock() {
    if (!dockForm.name.trim() || !dockForm.facility.trim()) return;
    try {
      await lensRun({ domain: 'logistics', action: 'docks-create', input: dockForm });
      setDockForm({ name: '', facility: '', kind: 'loading' });
      await refresh();
      onDataChanged?.();
    } catch (e) { console.error('[Docks] add', e); }
  }

  async function book() {
    if (!aptForm.dockId || !aptForm.startTime) return;
    try {
      const res = await lensRun({ domain: 'logistics', action: 'dock-appointments-book', input: { ...aptForm, date, durationMin: Number(aptForm.durationMin) || 60 } });
      if (res.data?.ok === false) alert(res.data?.error);
      else {
        setAptForm({ dockId: '', startTime: '09:00', durationMin: '60', truckNumber: '', kind: 'delivery' });
        await refresh();
        onDataChanged?.();
      }
    } catch (e) { console.error('[Docks] book', e); }
  }

  async function removeDock(id: string) {
    try {
      await lensRun({ domain: 'logistics', action: 'docks-delete', input: { id } });
      await refresh();
      onDataChanged?.();
    } catch (e) { console.error('[Docks] delete', e); }
  }

  async function removeAppt(id: string) {
    try {
      await lensRun({ domain: 'logistics', action: 'dock-appointments-delete', input: { id } });
      await refresh();
      onDataChanged?.();
    } catch (e) { console.error('[Docks] appointment delete', e); }
  }

  return (
    <div className="bg-[#0d1117] border border-amber-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Calendar className="w-4 h-4 text-amber-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Dock scheduling</span>
        <input type="date" value={date} onChange={e => setDate(e.target.value)} className="ml-auto text-xs bg-lattice-deep border border-lattice-border rounded px-2 py-0.5 text-white" />
      </header>

      <div className="p-3 border-b border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <span className="text-gray-400 uppercase text-[10px] flex items-center">Add dock:</span>
        <input value={dockForm.name} onChange={e => setDockForm({ ...dockForm, name: e.target.value })} placeholder="Dock name" className="px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white" />
        <input value={dockForm.facility} onChange={e => setDockForm({ ...dockForm, facility: e.target.value })} placeholder="Facility" className="px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white" />
        <button onClick={addDock} className="px-3 py-1 rounded bg-amber-500/30 text-amber-300 hover:bg-amber-500/50 inline-flex items-center justify-center gap-1"><Anchor className="w-3 h-3" />Add dock</button>
        {docks.map(d => (
          <div key={d.id} className="col-span-2 sm:col-span-4 flex items-center gap-2 text-[11px] text-gray-300">
            <input defaultValue={d.name} aria-label={`Rename dock ${d.name}`} onBlur={async (e) => {
              const name = e.target.value.trim();
              if (!name || name === d.name) return;
              await lensRun({ domain: 'logistics', action: 'docks-update', input: { id: d.id, name } });
              await refresh();
              onDataChanged?.();
            }} className="bg-transparent text-[11px] text-gray-100 border-b border-transparent focus:border-amber-500/40 outline-none w-28" />
            <span className="truncate">{d.facility}</span>
            <StickyDeleteConfirm onConfirm={() => removeDock(d.id)} armLabel="Delete" armAriaLabel={`Delete dock ${d.name}`} confirmLabel="Delete dock?" className="text-rose-300" />
          </div>
        ))}
      </div>

      <div className="p-3 border-b border-white/10 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
        <select value={aptForm.dockId} onChange={e => setAptForm({ ...aptForm, dockId: e.target.value })} className="col-span-2 px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white">
          <option value="">Select dock…</option>
          {docks.map(d => <option key={d.id} value={d.id}>{d.name} · {d.facility}</option>)}
        </select>
        <input type="time" value={aptForm.startTime} onChange={e => setAptForm({ ...aptForm, startTime: e.target.value })} className="px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white" />
        <input type="number" value={aptForm.durationMin} onChange={e => setAptForm({ ...aptForm, durationMin: e.target.value })} placeholder="Min" className="px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white" />
        <select value={aptForm.kind} onChange={e => setAptForm({ ...aptForm, kind: e.target.value as typeof aptForm.kind })} className="px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white">
          <option value="delivery">Delivery</option><option value="pickup">Pickup</option>
        </select>
        <input value={aptForm.truckNumber} onChange={e => setAptForm({ ...aptForm, truckNumber: e.target.value })} placeholder="Truck #" className="col-span-2 lg:col-span-3 px-2 py-1 bg-lattice-deep border border-lattice-border rounded text-white font-mono" />
        <button onClick={book} disabled={!aptForm.dockId} className="col-span-2 px-3 py-1 rounded bg-amber-500 text-black font-bold hover:bg-amber-400 disabled:opacity-40 inline-flex items-center justify-center gap-1"><Plus className="w-3 h-3" />Book</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-white/10">
        <input aria-label="Search appointments" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search dock, truck, kind…"
          className="flex-1 min-w-[160px] px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
        <select aria-label="Sort appointments" value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)}
          className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
          <option value="default">Delivered order</option>
          <option value="time">Start time</option>
          <option value="dock">Dock</option>
        </select>
      </div>

      <div className="max-h-80 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…</div>
        ) : appts.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400"><Calendar className="w-6 h-6 mx-auto mb-2 opacity-30" />No appointments on {date}.</div>
        ) : visibleAppts.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400">No appointments match the current search.</div>
        ) : (
          <ul className="divide-y divide-white/5">
            {visibleAppts.map(a => (
              <li key={a.id} className={cn('px-3 py-2 hover:bg-white/[0.03] group flex items-center gap-3', a.status === 'cancelled' && 'opacity-50')}>
                <div className="w-14 h-10 rounded bg-amber-500/15 flex flex-col items-center justify-center text-[10px] text-amber-300 font-mono">
                  <span className="font-bold">{a.startTime}</span>
                  <span className="text-[9px]">{a.durationMin}min</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-white">{a.dockName}</span>
                    <span className={cn('text-[9px] uppercase px-1.5 py-0.5 rounded', a.kind === 'pickup' ? 'bg-cyan-500/15 text-cyan-300' : 'bg-violet-500/15 text-violet-300')}>{a.kind}</span>
                  </div>
                  <div className="text-[10px] text-gray-400">{a.truckNumber || '—'}</div>
                </div>
                <StickyDeleteConfirm onConfirm={() => removeAppt(a.id)} armLabel={<X className="w-3 h-3" />} armAriaLabel="Delete appointment" confirmLabel="Delete appointment?" className="p-1 text-rose-400 hover:text-rose-300" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default DockAppointmentsPanel;
