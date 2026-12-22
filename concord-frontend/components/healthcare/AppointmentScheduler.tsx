'use client';

import { useCallback, useEffect, useState } from 'react';
import { Calendar, Search, Loader2, Phone, MapPin, Trash2, Pencil, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { SkeletonTableRows } from '@/components/ui';
import { InlineNotice, type Notice } from './InlineNotice';

/**
 * Appointments. This lens does not book anything: it cannot see any
 * office's calendar. So it does two honest things — it finds an office's
 * public phone number and address (NPI registry) so you can call, and it
 * keeps a list of appointments you already have, with a reminder time.
 */

export interface Appointment {
  id: string;
  title: string;
  providerName?: string;
  date: string;
  time: string;
  kind: string;
  place?: string;
  note?: string;
  personId?: string;
  reminderMinutes?: number;
  status: 'upcoming' | 'done' | 'cancelled';
}

export interface Provider {
  id: string;
  name: string;
  specialty?: string;
  practice?: string | null;
  phone?: string | null;
}

const REMINDERS: Array<[number, string]> = [
  [0, 'No reminder'], [60, '1 hour before'], [1440, '1 day before'], [10080, '1 week before'],
];

interface Draft { title: string; date: string; time: string; place: string; note: string; reminderMinutes: number }
const EMPTY: Draft = { title: '', date: '', time: '', place: '', note: '', reminderMinutes: 1440 };

export function AppointmentScheduler({ personId }: { personId?: string } = {}) {
  const [notice, setNotice] = useState<Notice>(null);
  const [view, setView] = useState<'mine' | 'find'>('mine');

  const [specialty, setSpecialty] = useState('Primary care');
  const [zipCode, setZipCode] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);

  const [list, setList] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await lensRun<{ appointments: Appointment[] }>({ domain: 'healthcare', action: 'appointment-list', input: { status: 'all', ...(personId ? { personId } : {}) } });
      setList(res.data?.result?.appointments || []);
    } catch { setNotice({ text: 'Could not load your appointments. Try again.', tone: 'error' }); }
    finally { setLoading(false); }
  }, [personId]);
  useEffect(() => { void load(); }, [load]);

  async function search() {
    setSearching(true); setSearched(true);
    try {
      const res = await lensRun({ domain: 'healthcare', action: 'providers-search', input: { specialty, zipCode: zipCode || undefined } });
      setProviders((res.data?.result?.providers || []) as Provider[]);
    } catch { setNotice({ text: 'Provider search failed. Try again.', tone: 'error' }); }
    finally { setSearching(false); }
  }

  function addFromProvider(p: Provider) {
    setDraft({ ...EMPTY, title: p.name, place: p.practice || '' });
    setEditingId(null); setFormOpen(true); setView('mine');
  }

  async function save() {
    if (!draft.title.trim() || !draft.date || !draft.time) {
      setNotice({ text: 'Add a name, a date and a time.', tone: 'error' });
      return;
    }
    const action = editingId ? 'appointment-update' : 'appointment-add';
    const input = { ...draft, ...(personId ? { personId } : {}), ...(editingId ? { id: editingId } : {}) };
    try {
      const res = await lensRun({ domain: 'healthcare', action, input });
      const data = res.data as { ok?: boolean; error?: string };
      if (data.ok === false) { setNotice({ text: String(data.error || 'Could not save.'), tone: 'error' }); return; }
      setDraft(EMPTY); setEditingId(null); setFormOpen(false);
      setNotice({ text: editingId ? 'Appointment updated.' : 'Appointment saved to your list.', tone: 'ok' });
      await load();
    } catch { setNotice({ text: 'Could not save. Try again.', tone: 'error' }); }
  }

  async function remove(id: string) {
    try {
      await lensRun({ domain: 'healthcare', action: 'appointment-delete', input: { id } });
      setConfirmDeleteId(null);
      await load();
    } catch { setNotice({ text: 'Could not delete. Try again.', tone: 'error' }); }
  }

  function edit(a: Appointment) {
    setDraft({ title: a.title, date: a.date, time: a.time, place: a.place || '', note: a.note || '', reminderMinutes: a.reminderMinutes ?? 0 });
    setEditingId(a.id); setFormOpen(true);
  }

  const field = 'px-2 py-1.5 bg-lattice-deep border border-lattice-border rounded text-white text-xs';

  return (
    <div className="bg-lattice-deep border border-cyan-500/20 rounded-lg overflow-hidden">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Calendar className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Appointments</span>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setView('mine')} className={cn('px-2 py-1 text-[11px] rounded', view === 'mine' ? 'bg-cyan-500/20 text-cyan-200' : 'text-gray-400 hover:text-white')}>My appointments</button>
          <button onClick={() => setView('find')} className={cn('px-2 py-1 text-[11px] rounded', view === 'find' ? 'bg-cyan-500/20 text-cyan-200' : 'text-gray-400 hover:text-white')}>Find an office</button>
        </div>
      </header>

      {view === 'find' ? (
        <div className="p-3 space-y-3">
          <p className="text-[11px] text-gray-400">Listings come from the public NPI registry. This app can&apos;t see an office&apos;s calendar, so it can&apos;t book for you. Call the office, then add the appointment to your list.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select aria-label="Specialty" value={specialty} onChange={e => setSpecialty(e.target.value)} className={field}>
              {['Primary care', 'Cardiology', 'Dermatology', 'Mental health', 'Pediatrics', 'OB/GYN', 'Orthopedics', 'Neurology'].map(s => <option key={s}>{s}</option>)}
            </select>
            <input aria-label="ZIP code" value={zipCode} onChange={e => setZipCode(e.target.value)} placeholder="ZIP code" className={field} />
            <button onClick={search} disabled={searching} className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400 disabled:opacity-50 text-xs">
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Search
            </button>
          </div>
          {searched && !searching && providers.length === 0 && <div className="py-8 text-center text-xs text-gray-400">No offices found. Try another ZIP code.</div>}
          <ul className="divide-y divide-white/5">
            {providers.map(p => (
              <li key={p.id} className="py-2.5 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-white">{p.name}</div>
                  <div className="text-[11px] text-gray-400">{[p.specialty, p.practice].filter(Boolean).join(' · ')}</div>
                </div>
                {p.phone ? (
                  <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10"><Phone className="w-3 h-3" />Call this office · {p.phone}</a>
                ) : <span className="text-[11px] text-gray-500">No phone number listed</span>}
                <button onClick={() => addFromProvider(p)} className="text-[11px] text-gray-300 hover:text-white underline">Add an appointment I booked</button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="p-3 space-y-3">
          {!formOpen && (
            <button onClick={() => { setDraft(EMPTY); setEditingId(null); setFormOpen(true); }} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400"><Plus className="w-3.5 h-3.5" />Add an appointment I already have</button>
          )}
          {formOpen && (
            <div className="rounded border border-white/10 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input aria-label="Who or what" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="Dr. name or reason" className={cn(field, 'sm:col-span-2')} />
              <input aria-label="Date" type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} className={field} />
              <input aria-label="Time" type="time" value={draft.time} onChange={e => setDraft({ ...draft, time: e.target.value })} className={field} />
              <input aria-label="Place" value={draft.place} onChange={e => setDraft({ ...draft, place: e.target.value })} placeholder="Place" className={cn(field, 'sm:col-span-2')} />
              <input aria-label="Note" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} placeholder="Note (optional)" className={cn(field, 'sm:col-span-2')} />
              <select aria-label="Reminder" value={draft.reminderMinutes} onChange={e => setDraft({ ...draft, reminderMinutes: Number(e.target.value) })} className={field}>
                {REMINDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <div className="flex gap-2 justify-end">
                <button onClick={() => { setFormOpen(false); setEditingId(null); setDraft(EMPTY); }} className="px-3 py-1.5 text-xs text-gray-300 hover:text-white">Cancel</button>
                <button onClick={save} className="px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">{editingId ? 'Save changes' : 'Save'}</button>
              </div>
            </div>
          )}
          {loading ? (
            <SkeletonTableRows rows={3} columns={3} />
          ) : list.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-gray-400">No appointments on your list yet.</div>
          ) : (
            <ul className="divide-y divide-white/5">
              {list.map(a => (
                <li key={a.id} className="py-2.5 flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-white">{a.title} <span className="text-gray-400">· {a.date} at {a.time}</span></div>
                    {(a.place || a.note) && <div className="text-[11px] text-gray-400 inline-flex items-center gap-1">{a.place && <MapPin className="w-3 h-3" />}{[a.place, a.note].filter(Boolean).join(' · ')}</div>}
                  </div>
                  {confirmDeleteId === a.id ? (
                    <span className="inline-flex items-center gap-2 text-xs">
                      <span className="text-gray-300">Delete this one?</span>
                      <button onClick={() => remove(a.id)} className="text-red-300 hover:text-red-200">Yes, delete</button>
                      <button onClick={() => setConfirmDeleteId(null)} className="text-gray-400 hover:text-white">Keep</button>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <button aria-label={`Edit ${a.title}`} onClick={() => edit(a)} className="p-1.5 text-gray-400 hover:text-white"><Pencil className="w-3.5 h-3.5" /></button>
                      <button aria-label={`Delete ${a.title}`} onClick={() => setConfirmDeleteId(a.id)} className="p-1.5 text-gray-400 hover:text-red-300"><Trash2 className="w-3.5 h-3.5" /></button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default AppointmentScheduler;
