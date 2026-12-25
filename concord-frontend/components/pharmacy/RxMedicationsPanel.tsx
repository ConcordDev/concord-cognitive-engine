'use client';

/**
 * RxMedicationsPanel — medication list, dose schedule, today's doses
 * and 30-day adherence. Hydrates via pharmacy.med-list / today-doses /
 * adherence-report.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Pill, Check, X, Clock, Archive, ChevronDown, ChevronRight, Pencil, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';

interface Medication { id: string; name: string; strength: string | null; form: string; quantity: number; refillsRemaining: number; hasSchedule: boolean; archived: boolean; personId?: string | null }
interface TodayDose { medId: string; medName: string; time: string; doseAmount: string; status: string; personId?: string | null }
interface AdherenceRow { medId: string; name: string; pct: number | null; personId?: string | null }
// Healthcare's household list (healthcare.people-list): the same people My Health shows.
interface Person { id: string; kind: string; displayName: string }
// A medicine with no person, or the account holder's own person, is the holder's.
const SELF = 'self';
// One label pair from pharmacy.drugInteractionCheck (openFDA drug labels).
interface LabelPair { drug1: string; drug2: string; sentence: string; labelName: string; labelDate: string | null }
interface PairNotice extends LabelPair { owner: string }
interface MedDetailSchedule { times: string[]; doseAmount: string; daysOfWeek: number[] }
interface MedDetail {
  // med-detail returns the raw stored record — it does NOT carry the
  // list-only `hasSchedule` derived field, so this is deliberately its
  // own shape rather than `Medication & {...}`.
  medication: { id: string; name: string; strength: string | null; form: string; quantity: number; refillsRemaining: number; condition: string | null; prescriber: string | null };
  schedule: MedDetailSchedule | null;
  adherence30d: { scheduled: number; taken: number; pct: number | null };
  daysOfSupply: number | null;
}
interface DoseHistoryEntry { id: string; medId: string; status: string; scheduledTime: string | null; date: string; createdAt: string }

export function RxMedicationsPanel({ onChange }: { onChange: () => void }) {
  const [meds, setMeds] = useState<Medication[]>([]);
  const [doses, setDoses] = useState<TodayDose[]>([]);
  const [adherence, setAdherence] = useState<{ overall: number | null; perMed: AdherenceRow[] }>({ overall: null, perMed: [] });
  const [people, setPeople] = useState<Person[]>([]);
  const [whose, setWhose] = useState<string>('all');
  const [pairs, setPairs] = useState<PairNotice[]>([]);
  const [pairNote, setPairNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', strength: '', form: 'tablet', quantity: '', refillsRemaining: '' });
  const [schedFor, setSchedFor] = useState<string | null>(null);
  const [schedTimes, setSchedTimes] = useState('08:00, 20:00');
  const [query, setQuery] = useState('');
  const [undoArmed, setUndoArmed] = useState<string | null>(null);

  // Details expand — pharmacy.med-detail + pharmacy.dose-history.
  const [detailFor, setDetailFor] = useState<string | null>(null);
  const [detail, setDetail] = useState<MedDetail | null>(null);
  const [history, setHistory] = useState<DoseHistoryEntry[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Inline edit — pharmacy.med-update.
  const [editFor, setEditFor] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ strength: '', condition: '', prescriber: '', quantity: '', refillsRemaining: '' });

  const refresh = useCallback(async () => {
    setLoading(true);
    const [m, t, a] = await Promise.all([
      lensRun('pharmacy', 'med-list', { includeArchived: true }),
      lensRun('pharmacy', 'today-doses', {}),
      lensRun('pharmacy', 'adherence-report', { days: 30 }),
    ]);
    if (m.data?.ok === false || t.data?.ok === false || a.data?.ok === false) {
      setLoadError(m.data?.error || t.data?.error || a.data?.error || 'Could not load medications.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    // Whose medicine each one is. The list is optional: without it every
    // medicine reads as the account holder's, as before.
    const p = await lensRun<{ people?: Person[] }>('healthcare', 'people-list', {}).catch(() => null);
    setPeople(Array.isArray(p?.data?.result?.people) ? p!.data!.result!.people! : []);
    setMeds(m.data?.result?.medications || []);
    setDoses(t.data?.result?.doses || []);
    setAdherence({ overall: a.data?.result?.overall ?? null, perMed: a.data?.result?.perMed || [] });
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Standing label check: each person's own active medicines are checked
  // against each other's FDA labels whenever that list changes, so a known
  // pair (warfarin + aspirin) stays flagged on the list, not only on add.
  // One person's medicine is never paired with someone else's.
  const pairKey = JSON.stringify(
    Object.entries(
      meds.filter((m) => !m.archived).reduce<Record<string, string[]>>((acc, m) => {
        const o = !m.personId || m.personId === people.find((p) => p.kind === 'self')?.id ? SELF : m.personId;
        (acc[o] ||= []).push(m.name);
        return acc;
      }, {}),
    ).map(([o, names]) => [o, [...names].sort()]).filter(([, names]) => names.length >= 2).sort(),
  );
  useEffect(() => {
    const groups = JSON.parse(pairKey) as [string, string[]][];
    if (groups.length === 0) { setPairs([]); setPairNote(null); return; }
    let cancelled = false;
    void (async () => {
      const found: PairNotice[] = [];
      let failed = false;
      for (const [owner, names] of groups) {
        try {
          const r = await lensRun<{ interactions?: LabelPair[] }>('pharmacy', 'drugInteractionCheck', { medications: names });
          if (r.data?.ok === false) { failed = true; continue; }
          for (const x of r.data?.result?.interactions || []) found.push({ ...x, owner });
        } catch { failed = true; }
      }
      if (cancelled) return;
      setPairs(found);
      setPairNote(failed ? 'The drug labels could not be read just now, so this list has not been checked for pairs.' : null);
    })();
    return () => { cancelled = true; };
  }, [pairKey]);

  // pharmacy-001: Escape closes the unsaved Add-medication form and
  // resets it, discarding the draft.
  useEffect(() => {
    if (!showAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAdd(false);
        setForm({ name: '', strength: '', form: 'tablet', quantity: '', refillsRemaining: '' });
        setError(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAdd]);

  const addMed = async () => {
    if (!form.name.trim()) { setError('Medication name is required.'); return; }
    const r = await lensRun('pharmacy', 'med-add', {
      name: form.name.trim(), strength: form.strength.trim(), form: form.form,
      quantity: Number(form.quantity) || 0, refillsRemaining: Number(form.refillsRemaining) || 0,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ name: '', strength: '', form: 'tablet', quantity: '', refillsRemaining: '' });
    setShowAdd(false); setError(null);
    await refresh(); onChange();
  };

  const setSchedule = async (medId: string) => {
    const times = schedTimes.split(',').map((t) => t.trim()).filter(Boolean);
    const r = await lensRun('pharmacy', 'schedule-set', { medId, times });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setSchedFor(null); setError(null);
    await refresh(); onChange();
  };

  const logDose = async (d: TodayDose, status: string) => {
    await lensRun('pharmacy', 'dose-log', { medId: d.medId, status, scheduledTime: d.time });
    await refresh(); onChange();
  };
  const archive = async (id: string) => { await lensRun('pharmacy', 'med-archive', { id }); await refresh(); onChange(); };
  const restore = async (id: string) => { await lensRun('pharmacy', 'med-archive', { id, unarchive: true }); await refresh(); onChange(); };

  const loadDetail = async (medId: string) => {
    setDetailLoading(true);
    const [d, h] = await Promise.all([
      lensRun('pharmacy', 'med-detail', { id: medId }),
      lensRun('pharmacy', 'dose-history', { medId }),
    ]);
    setDetail(d.data?.ok === false ? null : ((d.data?.result as MedDetail) || null));
    setHistory(h.data?.ok === false ? [] : ((h.data?.result as { doses?: DoseHistoryEntry[] })?.doses || []));
    setDetailLoading(false);
  };
  const toggleDetail = async (medId: string) => {
    if (detailFor === medId) { setDetailFor(null); setDetail(null); setHistory([]); return; }
    setDetailFor(medId);
    await loadDetail(medId);
  };

  const startEdit = (m: Medication & { condition?: string | null; prescriber?: string | null }) => {
    setEditFor(m.id);
    setEditForm({
      strength: m.strength || '', condition: (detail?.medication.id === m.id ? detail.medication.condition : '') || '',
      prescriber: (detail?.medication.id === m.id ? detail.medication.prescriber : '') || '',
      quantity: String(m.quantity ?? ''), refillsRemaining: String(m.refillsRemaining ?? ''),
    });
  };
  const saveEdit = async (medId: string) => {
    const r = await lensRun('pharmacy', 'med-update', {
      id: medId, strength: editForm.strength.trim(), condition: editForm.condition.trim(), prescriber: editForm.prescriber.trim(),
      quantity: Number(editForm.quantity) || 0, refillsRemaining: Number(editForm.refillsRemaining) || 0,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setEditFor(null); setError(null);
    await refresh(); onChange();
    if (detailFor === medId) await loadDetail(medId);
  };

  // pharmacy-002: med-list is fetched with includeArchived, so the list
  // carries both active and archived medications. The search filters both.
  // Whose a medicine is: the household person it was added for, or the holder.
  const selfId = people.find((p) => p.kind === 'self')?.id || null;
  const ownerOf = (personId?: string | null) => (!personId || personId === selfId ? SELF : personId);
  const nameOf = (owner: string) => owner === SELF ? 'You' : (people.find((p) => p.id === owner)?.displayName || 'Someone on your list');
  const owners = [...new Set(meds.filter((m) => !m.archived).map((m) => ownerOf(m.personId)))];
  const mixed = owners.length > 1;
  const forWhose = <T extends { personId?: string | null }>(x: T) => whose === 'all' || ownerOf(x.personId) === whose;
  const shownDoses = doses.filter(forWhose);
  const shownAdh = adherence.perMed.filter(forWhose).filter((x) => x.pct != null);
  const shownOverall = whose === 'all' ? adherence.overall : (shownAdh.length ? Math.round(shownAdh.reduce((a, x) => a + (x.pct as number), 0) / shownAdh.length) : null);

  const activeMeds = meds.filter((m) => !m.archived && forWhose(m));
  const archivedMeds = meds.filter((m) => m.archived);
  const matchesQuery = (m: Medication) => !query.trim() || m.name.toLowerCase().includes(query.trim().toLowerCase());
  const visibleMeds = activeMeds.filter(matchesQuery);
  const visibleArchived = archivedMeds.filter(matchesQuery);

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }
  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-4">
      {error && <div className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {mixed && (
        <div role="group" aria-label="Whose medicines" className="flex flex-wrap gap-1">
          {['all', ...owners].map((o) => (
            <button key={o} type="button" onClick={() => setWhose(o)} aria-pressed={whose === o}
              className={cn('px-2.5 py-1 text-[11px] rounded-full border', whose === o ? 'border-amber-500 bg-amber-500/15 text-amber-200' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200')}>
              {o === 'all' ? 'Everyone' : nameOf(o)}
            </button>
          ))}
        </div>
      )}

      {pairs.filter((x) => whose === 'all' || x.owner === whose).map((x, i) => (
        <div key={`pair-${i}`} role="alert" data-testid="rx-pair" className="rounded-lg border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
          <strong>Review with a pharmacist:</strong> {x.drug1} + {x.drug2}{mixed ? ` (for ${nameOf(x.owner)})` : ''}. The {x.labelName} label says: &ldquo;{x.sentence}&rdquo;{x.labelDate ? ` (label dated ${x.labelDate})` : ''}
        </div>
      ))}
      {pairNote && <p className="text-[11px] text-zinc-400">{pairNote}</p>}

      {/* Today's doses */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300 mb-2">
          <Clock className="w-3.5 h-3.5 text-amber-400" /> Today&apos;s doses
          {shownOverall != null && <span className="text-[10px] text-zinc-400">· {shownOverall}% adherence (30d){whose !== 'all' ? ` for ${nameOf(whose)}` : ''}</span>}
        </h3>
        {shownDoses.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No doses scheduled today. Set a schedule on a medication below.</p>
        ) : (
          <ul className="space-y-1">
            {shownDoses.map((d, i) => (
              <li key={`${d.medId}-${d.time}-${i}`}
                className={cn('flex items-center justify-between bg-zinc-900/70 border rounded-lg px-3 py-2',
                  d.status === 'taken' ? 'border-emerald-900/50' : d.status === 'pending' ? 'border-zinc-800' : 'border-zinc-800 opacity-60')}>
                <div>
                  <p className="text-xs text-zinc-200">{d.medName}</p>
                  <p className="text-[10px] text-zinc-400">{d.time} · {d.doseAmount}{mixed ? ` · for ${nameOf(ownerOf(d.personId))}` : ''}</p>
                </div>
                {d.status === 'pending' ? (
                  <div className="flex gap-1">
                    <button type="button" onClick={() => logDose(d, 'taken')}
                      className="flex items-center gap-1 px-2 py-1 text-[11px] bg-emerald-700/30 text-emerald-300 rounded-lg">
                      <Check className="w-3 h-3" /> Take
                    </button>
                    <button type="button" onClick={() => logDose(d, 'skipped')}
                      className="flex items-center gap-1 px-2 py-1 text-[11px] bg-zinc-800 text-zinc-400 rounded-lg">
                      <X className="w-3 h-3" /> Skip
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className={cn('text-[10px] capitalize', d.status === 'taken' ? 'text-emerald-400' : 'text-zinc-400')}>{d.status}</span>
                    {d.status === 'taken' && (undoArmed === `${d.medId}-${d.time}` ? (
                      <span className="flex items-center gap-1">
                        <button type="button" onClick={() => { setUndoArmed(null); void lensRun('pharmacy', 'dose-undo', { medId: d.medId, scheduledTime: d.time }).then(() => refresh()); }}
                          className="text-[10px] text-amber-300 hover:text-white">Confirm undo</button>
                        <button type="button" onClick={() => setUndoArmed(null)}
                          className="text-[10px] text-zinc-400 hover:text-white">Cancel</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setUndoArmed(`${d.medId}-${d.time}`)}
                        className="text-[10px] text-zinc-400 hover:text-white">Undo</button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Medications */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300">
            <Pill className="w-3.5 h-3.5 text-amber-400" /> Medications
          </h3>
          <button type="button" onClick={() => setShowAdd((v) => !v)}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-amber-700 hover:bg-amber-500 text-white rounded-lg">
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>

        {meds.length > 3 && (
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter medications…"
              aria-label="Filter medications"
              className="w-full bg-zinc-950 border border-zinc-700 rounded-lg pl-8 pr-2 py-1.5 text-xs text-zinc-100" />
          </div>
        )}

        {showAdd && (
          <div className="grid grid-cols-3 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 mb-2">
            <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="col-span-2 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <input placeholder="Strength" value={form.strength} onChange={(e) => setForm({ ...form, strength: e.target.value })}
              className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <select value={form.form} onChange={(e) => setForm({ ...form, form: e.target.value })}
              className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100">
              {['tablet', 'capsule', 'liquid', 'injection', 'inhaler', 'topical'].map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <input placeholder="Qty on hand" inputMode="numeric" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <input placeholder="Refills left" inputMode="numeric" value={form.refillsRemaining} onChange={(e) => setForm({ ...form, refillsRemaining: e.target.value })}
              className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <button type="button" onClick={addMed}
              className="col-span-2 bg-amber-700 hover:bg-amber-500 text-white text-xs font-medium rounded-lg px-2 py-1.5">Save medication</button>
            <button type="button" onClick={() => { setShowAdd(false); setForm({ name: '', strength: '', form: 'tablet', quantity: '', refillsRemaining: '' }); setError(null); }}
              className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium rounded-lg px-2 py-1.5">Cancel</button>
          </div>
        )}

        {meds.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No medications. Add one to start tracking doses.</p>
        ) : visibleMeds.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No medications match &quot;{query}&quot;.</p>
        ) : (
          <ul className="space-y-2">
            {visibleMeds.map((m) => {
              const adh = adherence.perMed.find((x) => x.medId === m.id);
              const isDetailOpen = detailFor === m.id;
              const isEditing = editFor === m.id;
              return (
                <li key={m.id} className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-semibold text-zinc-100">
                        {m.name} {m.strength && <span className="text-zinc-400 font-normal">{m.strength}</span>}
                      </p>
                      {mixed && <p className="text-[11px] font-medium text-amber-300/90" data-testid="rx-whose">For {nameOf(ownerOf(m.personId))}</p>}
                      <p className="text-[11px] text-zinc-400">
                        {m.quantity} {m.form}s on hand · {m.refillsRemaining} refills
                        {adh?.pct != null ? ` · ${adh.pct}% adherence` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => startEdit(m)} aria-label={`Edit ${m.name}`}
                        className="text-zinc-600 hover:text-amber-400 p-1">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => toggleDetail(m.id)} aria-label={isDetailOpen ? `Hide details for ${m.name}` : `Show details for ${m.name}`}
                        aria-expanded={isDetailOpen} className="text-zinc-600 hover:text-zinc-300 p-1">
                        {isDetailOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </button>
                      <StickyDeleteConfirm
                        onConfirm={() => archive(m.id)}
                        armLabel={<Archive className="w-3.5 h-3.5" />}
                        confirmLabel="Archive?"
                        armAriaLabel={`Archive ${m.name}`}
                        className="text-zinc-600 hover:text-zinc-400 p-1"
                      />
                    </div>
                  </div>

                  {isEditing && (
                    <div className="grid grid-cols-2 gap-2 mt-2 bg-zinc-950/60 border border-zinc-800 rounded-lg p-2.5">
                      <input placeholder="Strength" value={editForm.strength} onChange={(e) => setEditForm({ ...editForm, strength: e.target.value })}
                        className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <input placeholder="Condition" value={editForm.condition} onChange={(e) => setEditForm({ ...editForm, condition: e.target.value })}
                        className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <input placeholder="Prescriber" value={editForm.prescriber} onChange={(e) => setEditForm({ ...editForm, prescriber: e.target.value })}
                        className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <input placeholder="Qty on hand" inputMode="numeric" value={editForm.quantity} onChange={(e) => setEditForm({ ...editForm, quantity: e.target.value })}
                        className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <input placeholder="Refills left" inputMode="numeric" value={editForm.refillsRemaining} onChange={(e) => setEditForm({ ...editForm, refillsRemaining: e.target.value })}
                        className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => saveEdit(m.id)}
                          className="flex-1 bg-amber-700 hover:bg-amber-500 text-white text-[11px] font-medium rounded-lg px-2 py-1">Save</button>
                        <button type="button" onClick={() => setEditFor(null)}
                          className="px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200">Cancel</button>
                      </div>
                    </div>
                  )}

                  {isDetailOpen && (
                    <div className="mt-2 bg-zinc-950/60 border border-zinc-800 rounded-lg p-2.5 text-[11px] text-zinc-300 space-y-1.5">
                      {detailLoading ? (
                        <div className="flex items-center gap-1.5 text-zinc-400"><Loader2 className="w-3 h-3 animate-spin" /> Loading details…</div>
                      ) : detail && detail.medication.id === m.id ? (
                        <>
                          <p>
                            {detail.medication.condition && <span>Condition: {detail.medication.condition}. </span>}
                            {detail.medication.prescriber && <span>Prescriber: {detail.medication.prescriber}. </span>}
                            {detail.daysOfSupply != null && <span>Days of supply: {detail.daysOfSupply}. </span>}
                          </p>
                          {detail.adherence30d.scheduled > 0 && (
                            <p className="text-zinc-400">
                              30d adherence: {detail.adherence30d.taken}/{detail.adherence30d.scheduled} doses
                              {detail.adherence30d.pct != null ? ` (${detail.adherence30d.pct}%)` : ''}
                            </p>
                          )}
                          <div>
                            <p className="text-zinc-400 mb-1">Recent dose history</p>
                            {history.length === 0 ? (
                              <p className="italic text-zinc-500">No doses logged yet.</p>
                            ) : (
                              <ul className="space-y-0.5">
                                {history.slice(0, 8).map((h) => (
                                  <li key={h.id} className="flex items-center justify-between">
                                    <span>{h.date}{h.scheduledTime ? ` · ${h.scheduledTime}` : ''}</span>
                                    <span className={cn('capitalize', h.status === 'taken' ? 'text-emerald-400' : h.status === 'missed' ? 'text-rose-400' : 'text-zinc-400')}>{h.status}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="italic text-zinc-500">Details unavailable.</p>
                      )}
                    </div>
                  )}

                  {schedFor === m.id ? (
                    <div className="flex gap-1 mt-2">
                      <input value={schedTimes} onChange={(e) => setSchedTimes(e.target.value)} placeholder="08:00, 20:00"
                        className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                      <button type="button" onClick={() => setSchedule(m.id)}
                        className="px-2.5 py-1 text-[11px] bg-amber-700 hover:bg-amber-500 text-white rounded-lg">Save</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => { setSchedFor(m.id); setSchedTimes('08:00, 20:00'); }}
                      className="mt-1.5 text-[11px] text-amber-400 hover:text-amber-300">
                      {m.hasSchedule ? 'Edit schedule' : '+ Set dose schedule'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* pharmacy-002: archived medications stay findable and restorable. */}
      {archivedMeds.length > 0 && (
        <section data-testid="rx-archived">
          <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300 mb-2">
            <Archive className="w-3.5 h-3.5 text-amber-400" /> Archived
          </h3>
          {visibleArchived.length === 0 ? (
            <p className="text-[11px] text-zinc-400 italic">No archived medications match &quot;{query}&quot;.</p>
          ) : (
            <ul className="space-y-2">
              {visibleArchived.map((m) => (
                <li key={m.id} className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-semibold text-zinc-100">
                        {m.name} {m.strength && <span className="text-zinc-400 font-normal">{m.strength}</span>}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {m.quantity} {m.form}s on hand · {m.refillsRemaining} refills
                      </p>
                    </div>
                    <button type="button" onClick={() => restore(m.id)} aria-label={`Restore ${m.name}`}
                      className="px-2.5 py-1 text-[11px] bg-amber-700 hover:bg-amber-500 text-white rounded-lg">
                      Restore
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
