'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { InlineNotice, type Notice } from './InlineNotice';
import { chartName } from './age';

interface Patient { id: string; firstName: string; lastName: string }
interface Visit { id: string; title: string; provider?: string; time: string; date: string; personId?: string; status: 'upcoming' | 'checked_in' | 'done' | 'no_show' | 'cancelled'; place?: string }

const STATUS_LABEL: Record<Visit['status'], string> = { upcoming: 'Booked', checked_in: 'Checked in', done: 'Seen', no_show: 'No-show', cancelled: 'Cancelled' };
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Clinic day view: one day, grouped by provider. Add a visit for a Clinic
 * patient, check them in, mark a no-show, mark seen. For training and demos;
 * it is not a scheduling system an office could run on.
 */
export function ClinicDay() {
  const [date, setDate] = useState(today());
  const [visits, setVisits] = useState<Visit[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [draft, setDraft] = useState({ patientId: '', provider: '', time: '09:00', title: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [v, p] = await Promise.all([
        lensRun<{ appointments: Visit[] }>({ domain: 'healthcare', action: 'appointment-list', input: { status: 'all', date } }),
        lensRun<{ patients: Patient[] }>({ domain: 'healthcare', action: 'patients-list', input: {} }),
      ]);
      setVisits(v.data?.result?.appointments || []); setPatients(p.data?.result?.patients || []);
    } catch { setNotice({ text: 'Could not load the day. Try again.', tone: 'error' }); }
    finally { setLoading(false); }
  }, [date]);
  useEffect(() => { void load(); }, [load]);

  async function call(action: string, input: Record<string, unknown>, okText?: string): Promise<boolean> {
    try {
      const r = await lensRun({ domain: 'healthcare', action, input });
      const d = r.data as { ok?: boolean; error?: string; message?: string };
      if (d?.ok === false) { setNotice({ text: d.message || d.error || 'That did not work.', tone: 'error' }); return false; }
      if (okText) setNotice({ text: okText, tone: 'ok' });
      await load(); return true;
    } catch { setNotice({ text: 'That did not work. Try again.', tone: 'error' }); return false; }
  }

  async function addVisit() {
    const pt = patients.find((p) => p.id === draft.patientId);
    if (!pt) { setNotice({ text: 'Pick a patient first.', tone: 'error' }); return; }
    if (await call('appointment-add', { title: draft.title.trim() || `Visit: ${chartName(pt)}`, personId: pt.id, provider: draft.provider, date, time: draft.time }, 'Visit added.')) setDraft({ ...draft, title: '' });
  }

  const nameOf = (id?: string) => { const p = patients.find((x) => x.id === id); return p ? chartName(p) : ''; };
  const byProvider = new Map<string, Visit[]>();
  for (const v of visits) { const k = v.provider || 'Unassigned'; byProvider.set(k, [...(byProvider.get(k) || []), v]); }
  const field = 'rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white';

  return (
    <div className="space-y-3">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <header className="flex flex-wrap items-center gap-3">
        <CalendarDays className="h-4 w-4 text-cyan-400" />
        <h2 className="text-sm font-semibold text-white">Clinic day</h2>
        <input aria-label="Day" type="date" value={date} onChange={(e) => setDate(e.target.value || today())} className={field} />
        <span className="text-[11px] text-gray-400">For training and demos. Not a scheduling system an office can run on.</span>
      </header>

      <div className="grid grid-cols-1 gap-2 rounded border border-white/10 p-3 sm:grid-cols-5">
        <select aria-label="Patient" value={draft.patientId} onChange={(e) => setDraft({ ...draft, patientId: e.target.value })} className={cn(field, 'sm:col-span-2')}>
          <option value="">Patient…</option>
          {patients.map((p) => <option key={p.id} value={p.id}>{chartName(p)}</option>)}
        </select>
        <input aria-label="Provider" value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })} placeholder="Provider" className={field} />
        <input aria-label="Time" type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} className={field} />
        <button onClick={addVisit} className="rounded bg-cyan-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-cyan-400">Add visit</button>
      </div>

      {loading ? <div className="flex justify-center py-8 text-gray-400"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>
        : visits.length === 0 ? <p className="py-8 text-center text-xs text-gray-400">No visits on {date}. Add one above.</p>
        : [...byProvider.entries()].map(([prov, list]) => (
          <section key={prov} aria-label={prov}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-300">{prov}</h3>
            <ul className="divide-y divide-white/5 rounded border border-white/10">
              {list.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="w-12 font-mono text-xs text-gray-400">{v.time}</span>
                  <span className="min-w-0 flex-1 text-white">{nameOf(v.personId) || v.title}</span>
                  <span className="text-[11px] text-gray-300" data-status={v.status}>{STATUS_LABEL[v.status]}</span>
                  {v.status === 'upcoming' && (
                    <span className="inline-flex gap-2 text-xs">
                      <button onClick={() => call('appointment-check-in', { id: v.id })} className="rounded border border-cyan-500/40 px-2 py-0.5 text-cyan-200 hover:bg-cyan-500/10">Check in</button>
                      <button onClick={() => call('appointment-update', { id: v.id, status: 'no_show' })} className="rounded border border-white/15 px-2 py-0.5 text-gray-200 hover:text-white">No-show</button>
                    </span>
                  )}
                  {v.status === 'checked_in' && <button onClick={() => call('appointment-update', { id: v.id, status: 'done' })} className="rounded border border-white/15 px-2 py-0.5 text-xs text-gray-200 hover:text-white">Mark seen</button>}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}

export default ClinicDay;
