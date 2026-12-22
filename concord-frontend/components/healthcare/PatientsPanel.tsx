'use client';

import { useEffect, useState } from 'react';
import { Users, Plus, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { SkeletonTableRows } from '@/components/ui';
import { InlineNotice, type Notice } from './InlineNotice';

interface Patient {
  id: string; mrn: string; firstName: string; lastName: string;
  dob: string; sex: string; phone: string; email: string;
  insurancePlan: string; insuranceMemberId: string;
}

export function PatientsPanel({ onSelect }: { onSelect: (patientId: string) => void }) {
  const [notice, setNotice] = useState<Notice>(null);
  const [list, setList] = useState<Patient[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  // FIX-healthcare-011: the list had search but no sort control. The
  // server order (name) stays the default; MRN is the other key a
  // front desk actually looks people up by.
  const [sortBy, setSortBy] = useState<'name' | 'mrn'>('name');
  const sorted = sortBy === 'mrn'
    ? [...list].sort((a, b) => String(a.mrn).localeCompare(String(b.mrn)))
    : list;
  const [draft, setDraft] = useState({ firstName: '', lastName: '', dob: '', sex: 'U' as 'M' | 'F' | 'X' | 'U', phone: '', email: '', insurancePlan: '', insuranceMemberId: '', address: '' });
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => { refresh(); }, []);

  // FIX-healthcare-007: the New patient form is an inline panel, not a
  // dialog, so the shared dialog Escape handling never reached it — it
  // had no Cancel/Close control and Escape did nothing. While the form
  // is open, Escape closes it; the form also carries its own Cancel.
  useEffect(() => {
    if (!creating) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setCreating(false);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [creating]);

  async function refresh(query = '') {
    setLoading(true);
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'patients-list', input: query ? { q: query } : {} });
      const patients = (r.data?.result?.patients || []) as Patient[];
      setList(patients);
      if (!query) setTotal(patients.length);
    } catch (e) { console.error('[Patients] list failed', e); }
    finally { setLoading(false); }
  }

  // FIX-healthcare-001: a blank submit refuses by name instead of silently doing nothing.
  const [formError, setFormError] = useState('');

  async function create() {
    if (!draft.firstName.trim() || !draft.lastName.trim()) { setFormError('First and last name are required to register a patient.'); return; }
    setFormError('');
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'patients-create', input: draft });
      if (r.data?.ok === false) { setNotice({ text: String(r.data?.error || 'That did not work.'), tone: 'error' }); return; }
      setDraft({ firstName: '', lastName: '', dob: '', sex: 'U', phone: '', email: '', insurancePlan: '', insuranceMemberId: '', address: '' });
      setCreating(false);
      await refresh();
      if (r.data?.result?.patient) onSelect(r.data.result.patient.id);
    } catch (e) { console.error('[Patients] create failed', e); }
  }

  async function removePatient(id: string) {
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'patients-delete', input: { id } });
      if (r.data?.ok === false) { setNotice({ text: String(r.data?.error || 'Could not remove the patient'), tone: 'error' }); return; }
      setConfirmId(null);
      await refresh(q);
    } catch (e) { console.error('[Patients] delete failed', e); }
  }

  function age(dob: string): string {
    if (!dob) return '—';
    const d = new Date(dob); if (isNaN(d.getTime())) return '—';
    const now = new Date();
    let a = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a--;
    return `${a}y`;
  }

  return (
    <div className="bg-lattice-deep border border-cyan-500/15 rounded-lg overflow-hidden">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <header className="px-4 py-2.5 border-b border-white/10 flex items-center gap-2">
        <Users className="w-4 h-4 text-cyan-400" />
        <span className="text-sm font-semibold text-gray-200">Patients</span>
        <span className="text-[10px] text-gray-400">{q ? `${list.length} of ${total}` : list.length}</span>
        <div className="ml-2 flex items-center gap-1 flex-1 max-w-[300px]">
          <Search className="w-3.5 h-3.5 text-gray-400" />
          <input
            value={q}
            onChange={e => { setQ(e.target.value); refresh(e.target.value); }}
            placeholder="Search name or MRN…"
            className="flex-1 bg-transparent text-xs text-white outline-none px-1"
          />
        </div>
        <select
          value={sortBy}
          onChange={e => setSortBy(e.target.value as 'name' | 'mrn')}
          aria-label="Sort patients"
          className="bg-transparent text-[11px] text-gray-300 outline-none border border-white/10 rounded px-1.5 py-1"
        >
          <option value="name">Sort: Name</option>
          <option value="mrn">Sort: MRN</option>
        </select>
        <button onClick={() => setCreating(v => !v)} className="px-2.5 py-1 text-xs rounded bg-cyan-500 text-black font-semibold hover:bg-cyan-400 inline-flex items-center gap-1">
          <Plus className="w-3 h-3" />New
        </button>
      </header>

      {creating && (
        <div className="px-4 py-3 border-b border-white/10 grid grid-cols-12 gap-2">
          <input value={draft.firstName} onChange={e => setDraft({ ...draft, firstName: e.target.value })} aria-label="First name" placeholder="First name *" className="col-span-3 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input value={draft.lastName} onChange={e => setDraft({ ...draft, lastName: e.target.value })} aria-label="Last name" placeholder="Last name *" className="col-span-3 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          {/* FIX-healthcare-013: DOB and Sex carried aria-labels (the
              screen-reader leg was cured) but no VISIBLE label — a date
              input shows no placeholder and the select shows only its
              current value, so sighted users met two unlabelled fields
              in a form where every other field's placeholder names it.
              Both now carry the visible caption the SymptomChecker form
              uses, wrapped in a real <label>. */}
          <label className="col-span-3 block">
            <span className="block text-[10px] uppercase text-gray-400 mb-0.5">Date of birth</span>
            <input type="date" aria-label="Date of birth" value={draft.dob} onChange={e => setDraft({ ...draft, dob: e.target.value })} className="w-full px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white font-mono" />
          </label>
          <label className="col-span-3 block">
            <span className="block text-[10px] uppercase text-gray-400 mb-0.5">Sex</span>
            <select aria-label="Sex" value={draft.sex} onChange={e => setDraft({ ...draft, sex: e.target.value as typeof draft.sex })} className="w-full px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
              <option value="U">Unknown</option>
              <option value="F">Female</option>
              <option value="M">Male</option>
              <option value="X">Non-binary</option>
            </select>
          </label>
          <input value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} aria-label="Phone" placeholder="Phone" className="col-span-3 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })} aria-label="Email" placeholder="Email" className="col-span-4 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input value={draft.insurancePlan} onChange={e => setDraft({ ...draft, insurancePlan: e.target.value })} aria-label="Insurance plan" placeholder="Insurance plan" className="col-span-3 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input value={draft.insuranceMemberId} onChange={e => setDraft({ ...draft, insuranceMemberId: e.target.value })} aria-label="Member ID" placeholder="Member ID" className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white font-mono" />
          <input value={draft.address} onChange={e => setDraft({ ...draft, address: e.target.value })} aria-label="Address" placeholder="Address" className="col-span-12 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          {formError && <p role="alert" className="col-span-12 text-xs text-rose-300">{formError}</p>}
          <button onClick={create} className="col-span-9 px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">Register patient</button>
          <button type="button" onClick={() => setCreating(false)} className="col-span-3 px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
        </div>
      )}

      <div className="max-h-[28rem] overflow-y-auto">
        {loading ? (
          <SkeletonTableRows rows={5} columns={3} />
        ) : list.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400"><Users className="w-6 h-6 mx-auto mb-2 opacity-30" />{q ? `No patients match “${q}”.` : 'No patients yet.'}</div>
        ) : (
          <ul className="divide-y divide-white/5">
            {sorted.map(p => (
              <li key={p.id} onClick={() => onSelect(p.id)} className="px-4 py-2.5 hover:bg-white/[0.02] cursor-pointer flex items-center gap-3">
                <div className={cn(
                  'w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0',
                  p.sex === 'F' ? 'bg-rose-500/15 text-rose-300' : p.sex === 'M' ? 'bg-cyan-500/15 text-cyan-300' : 'bg-amber-500/15 text-amber-300',
                )}>{p.firstName.slice(0, 1)}{p.lastName.slice(0, 1)}</div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-white truncate">{p.lastName}, {p.firstName}</div>
                  <div className="text-[10px] text-gray-400 truncate tabular-nums">
                    <span className="font-mono">{p.mrn}</span>
                    {p.dob && <span> · DOB {p.dob} ({age(p.dob)})</span>}
                    <span> · {p.sex}</span>
                    {p.insurancePlan && <span> · {p.insurancePlan}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmId === p.id) void removePatient(p.id);
                    else setConfirmId(p.id);
                  }}
                  className="text-[10px] text-rose-300 hover:text-rose-200"
                >
                  {confirmId === p.id ? 'Confirm remove' : 'Remove'}
                </button>
                <span className="text-[10px] text-cyan-300">Open chart →</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default PatientsPanel;
