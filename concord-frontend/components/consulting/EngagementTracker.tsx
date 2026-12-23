'use client';

/**
 * EngagementTracker — a consulting-engagement workbench: track client
 * engagements with rates and hour budgets, log billable time, and view
 * a utilization dashboard. Wires the consulting.engagement-* / time-log
 * / consulting-dashboard macros.
 */

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Plus, Trash2, Loader2, Pencil, Check, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';
import { saveServerFile, type ServerFile } from '@/components/projects/download';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { usd } from './money';

interface TimeEntry { id: string; hours: number; note: string; date: string }
interface Engagement { id: string; name: string; client: string; rate: number; budgetHours: number; status: string; timeEntries: TimeEntry[]; loggedHours: number; billed: number; unbilled: number; invoiced: number; utilizationPct: number; projectId?: string | null; projectName?: string | null; projectKey?: string | null; openIssues?: number }
interface Dash { engagements: number; active: number; loggedHours: number; billed: number }

const EDITABLE_STATUSES = ['active', 'on_hold', 'complete'] as const;

export function EngagementTracker({ onChanged, newFocusSignal = 0 }: { onChanged?: () => void; newFocusSignal?: number } = {}) {
  // FIX-consulting-004: the workspace's floating '+ New' CTA bumps
  // newFocusSignal; the create form is always rendered, so the visible
  // response is focus landing in its first field.
  const nameInputRef = useRef<HTMLInputElement>(null);
  const actedSignalRef = useRef(newFocusSignal);
  useEffect(() => {
    if (newFocusSignal > actedSignalRef.current) {
      actedSignalRef.current = newFocusSignal;
      nameInputRef.current?.focus();
    }
  }, [newFocusSignal]);
  const [active, setActive] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', client: '', rate: '', budgetHours: '' });
  const [formError, setFormError] = useState('');
  const [timeForm, setTimeForm] = useState({ hours: '', note: '' });
  const [engQuery, setEngQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ rate: '', budgetHours: '', status: 'active' as string });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['consulting', 'engagement-tracker'],
    queryFn: async () => {
    const [el, d] = await Promise.all([
      lensRun('consulting', 'engagement-list', {}),
      lensRun('consulting', 'consulting-dashboard', {}),
    ]);
      if (!el.data?.ok) throw new Error(el.data?.error || 'Could not load engagements');
      if (!d.data?.ok) throw new Error(d.data?.error || 'Could not load practice dashboard');
      return {
        engs: (el.data.result?.engagements as Engagement[]) || [],
        dash: (d.data.result as Dash) || null,
      };
    },
  });
  const engs = data?.engs || [];
  const dash = data?.dash || null;

  // FIX-consulting-003: rate / budget hours used to be sent as raw
  // Number(text) — junk became NaN and negatives were clamped to 0 by the
  // server, both in silence. Refuse at the form, in words.
  function badAmount(label: string, raw: string): string {
    if (raw.trim() === '') return '';
    const v = Number(raw);
    if (!Number.isFinite(v)) return `${label} must be a number.`;
    if (v < 0) return `${label} can't be negative.`;
    return '';
  }
  async function addEng() {
    if (!form.name.trim()) return;
    const err = badAmount('Rate', form.rate) || badAmount('Budget hours', form.budgetHours);
    if (err) { setFormError(err); return; }
    setFormError('');
    const r = await lensRun('consulting', 'engagement-create', {
      name: form.name.trim(), client: form.client.trim(),
      rate: form.rate ? Number(form.rate) : 0, budgetHours: form.budgetHours ? Number(form.budgetHours) : 0,
    });
    if (!r.data?.ok) { setFormError(r.data?.message || r.data?.error || 'Could not add the engagement.'); return; }
    setForm({ name: '', client: '', rate: '', budgetHours: '' });
    await refetch();
    onChanged?.();
  }
  async function delEng(e: Engagement) {
    // FIX-consulting-005: the caller's StickyDeleteConfirm is the
    // confirmation (its label names the logged-time consequence when the
    // engagement has hours); the native window.confirm that used to gate
    // only the hours>0 path is gone — every delete confirms the same way.
    const hours = (e.timeEntries || []).reduce((n, t) => n + (Number(t.hours) || 0), 0);
    if (!(await act('engagement-delete', { id: e.id, confirmDeleteTime: hours > 0 }))) return;
    if (active === e.id) setActive(null);
    await refetch();
    onChanged?.();
  }
  async function logTime(engagementId: string) {
    if (!timeForm.hours) return;
    const err = badAmount('Hours', timeForm.hours);
    if (err) { setFormError(err); return; }
    setFormError('');
    const r = await lensRun('consulting', 'time-log', { engagementId, hours: Number(timeForm.hours), note: timeForm.note.trim() });
    if (!r.data?.ok) { setFormError(r.data?.message || r.data?.error || 'Could not log that time.'); return; }
    setTimeForm({ hours: '', note: '' });
    await refetch();
    onChanged?.();
  }
  function openEdit(e: Engagement) {
    setEditingId(e.id);
    setEditForm({ rate: String(e.rate), budgetHours: String(e.budgetHours), status: e.status });
  }
  async function saveEdit(id: string) {
    const err = badAmount('Rate', editForm.rate) || badAmount('Budget hours', editForm.budgetHours);
    if (err) { setFormError(err); return; }
    setFormError('');
    const r = await lensRun('consulting', 'engagement-update', {
      id,
      rate: editForm.rate ? Number(editForm.rate) : undefined,
      budgetHours: editForm.budgetHours ? Number(editForm.budgetHours) : undefined,
      status: editForm.status,
    });
    if (!r.data?.ok) { setFormError(r.data?.message || r.data?.error || 'Could not save that engagement.'); return; }
    setEditingId(null);
    await refetch();
    onChanged?.();
  }

  if (isLoading) return <div className="flex items-center justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) {
    return (
      <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-4 text-center" role="alert">
        <p className="text-sm text-rose-300">{error instanceof Error ? error.message : 'Could not load engagements'}</p>
        <button type="button" onClick={() => void refetch()} className="mt-2 text-xs font-semibold text-rose-200 underline">Retry</button>
      </div>
    );
  }

  const eq = engQuery.trim().toLowerCase();
  const visibleEngs = eq
    ? engs.filter(e => e.name.toLowerCase().includes(eq) || (e.client || '').toLowerCase().includes(eq) || (e.status || '').toLowerCase().includes(eq))
    : engs;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Briefcase className="w-4 h-4 text-indigo-400" />
        <h2 className="text-sm font-bold text-zinc-100">Engagement Tracker</h2>
        <button type="button" onClick={() => { void lensRun('consulting', 'time-export', {}).then((r) => { saveServerFile(r.data?.result as ServerFile); }); }}
          className="ml-auto min-h-11 rounded border border-zinc-700 px-2 text-[11px] text-zinc-300 hover:text-white">Export time as CSV</button>
      </div>
      <p className="text-[10px] text-zinc-400 mb-3">
        Engagement status, rates, and time logs — for freeform briefs and scope notes,
        open Engagement notes in the records rail.
      </p>

      {dash && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
          {([['Engagements', dash.engagements], ['Active', dash.active], ['Hours', dash.loggedHours], ['Billable', usd(dash.billed)]] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-zinc-100">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}

      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 mb-3 flex flex-wrap gap-1.5">
        <input ref={nameInputRef} aria-label="New engagement name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Engagement"
          className="flex-1 min-w-[110px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={form.client} onChange={e => setForm({ ...form, client: e.target.value })} placeholder="client"
          className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={form.rate} onChange={e => setForm({ ...form, rate: e.target.value })} placeholder="$/hr"
          className="w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={form.budgetHours} onChange={e => setForm({ ...form, budgetHours: e.target.value })} placeholder="budget h"
          className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <button onClick={addEng} disabled={!form.name.trim()}
          className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40">Add</button>
      </div>
      {formError && <p role="alert" className="text-[11px] text-rose-300 mb-2">{formError}</p>}

      {engs.length > 1 && (
        <input value={engQuery} onChange={e => setEngQuery(e.target.value)} placeholder="Search engagements…"
          aria-label="Search engagements"
          className="w-full mb-2 bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
      )}
      <ul className="space-y-1">
        {engs.length === 0 && <li className="text-xs text-zinc-400 italic py-3 text-center">No engagements yet.</li>}
        {engs.length > 0 && visibleEngs.length === 0 && <li className="text-xs text-zinc-400 italic py-3 text-center">No engagements match &ldquo;{engQuery.trim()}&rdquo;.</li>}
        {visibleEngs.map(e => (
          <li key={e.id} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
            <div className="group flex items-center gap-2">
              <button onClick={() => setActive(active === e.id ? null : e.id)} className="text-left min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-100 truncate">{e.name}</p>
                <p className="text-[10px] text-zinc-400">{e.client} · {e.loggedHours} h logged · {usd(e.unbilled)} unbilled · {usd(e.invoiced)} invoiced · {e.utilizationPct}% of budget · {e.status}{e.projectName ? ` · project ${e.projectName} (${e.openIssues ?? 0} open ${e.openIssues === 1 ? 'issue' : 'issues'})` : ''}</p>
              </button>
              <button aria-label={`Edit ${e.name}`} onClick={() => openEdit(e)} className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-indigo-300"><Pencil className="w-3 h-3" /></button>
              <StickyDeleteConfirm onConfirm={() => { void delEng(e); }} className="text-rose-400" armAriaLabel={`Delete ${e.name}`} confirmLabel={e.loggedHours > 0 ? `Delete “${e.name}”? Also deletes ${e.loggedHours}h of logged time.` : `Delete “${e.name}”?`} confirmAriaLabel={`Confirm delete ${e.name}`} armLabel={<Trash2 className="w-3 h-3" />} />
            </div>
            {editingId === e.id && (
              <div className="mt-2 pt-2 border-t border-zinc-800 flex flex-wrap items-center gap-1.5">
                <label className="text-[10px] text-zinc-400">Rate $/hr
                  <input value={editForm.rate} onChange={e2 => setEditForm({ ...editForm, rate: e2.target.value })}
                    className="ml-1.5 w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                </label>
                <label className="text-[10px] text-zinc-400">Budget h
                  <input value={editForm.budgetHours} onChange={e2 => setEditForm({ ...editForm, budgetHours: e2.target.value })}
                    className="ml-1.5 w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                </label>
                <select aria-label="Engagement status" value={editForm.status} onChange={e2 => setEditForm({ ...editForm, status: e2.target.value })}
                  className="min-h-11 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200">
                  {EDITABLE_STATUSES.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                </select>
                <button onClick={() => saveEdit(e.id)} className="px-2 py-1 text-[11px] rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1"><Check className="w-3 h-3" />Save</button>
                <button onClick={() => setEditingId(null)} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 inline-flex items-center gap-1"><X className="w-3 h-3" />Cancel</button>
              </div>
            )}
            {active === e.id && (
              <div className="mt-2 pt-2 border-t border-zinc-800">
                {e.timeEntries.map(t => (
                  <p key={t.id} className="text-[11px] text-zinc-400"><span className="text-indigo-400">{t.hours}h</span> · {t.date}{t.note ? ` — ${t.note}` : ''}</p>
                ))}
                <div className="flex gap-1 mt-1">
                  <input value={timeForm.hours} onChange={e2 => setTimeForm({ ...timeForm, hours: e2.target.value })} placeholder="hours"
                    className="w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                  <input value={timeForm.note} onChange={e2 => setTimeForm({ ...timeForm, note: e2.target.value })} placeholder="note"
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                  <button onClick={() => logTime(e.id)} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 inline-flex items-center gap-1">
                    <Plus className="w-3 h-3" />Log
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
