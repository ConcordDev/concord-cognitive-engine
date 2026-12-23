'use client';

/**
 * ExpenseTracker — log expenses and reimbursables against engagements,
 * approve / reject / reimburse them, and roll up totals. Wires
 * consulting.expense-create / expense-list / expense-update / expense-delete.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Receipt, Loader2, Trash2, Plus, Check } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

interface Expense {
  id: string; engagementId: string; engagementName: string; description: string;
  category: string; amount: number; reimbursable: boolean; billable: boolean; status: string; date: string;
}
interface EngagementOption { id: string; name: string }

const STATUS_COLOR: Record<string, string> = {
  pending: 'text-amber-400 bg-amber-500/10',
  approved: 'text-sky-400 bg-sky-500/10',
  rejected: 'text-rose-400 bg-rose-500/10',
  reimbursed: 'text-emerald-400 bg-emerald-500/10',
};
const NEXT_STATUS = ['pending', 'approved', 'reimbursed'];

export function ExpenseTracker({ engagements }: { engagements: EngagementOption[] }) {
  const [form, setForm] = useState({ engagementId: '', description: '', category: '', amount: '', reimbursable: true, billable: false });
  const [error, setError] = useState('');

  const { data, isLoading, isError, error: loadError, refetch } = useQuery({
    queryKey: ['consulting', 'expenses'],
    queryFn: async () => {
    const r = await lensRun('consulting', 'expense-list', {});
      if (!r.data?.ok) throw new Error(r.data?.message || r.data?.error || 'Could not load expenses');
    const res = r.data?.result as { expenses?: Expense[]; total?: number; reimbursable?: number; billable?: number; approved?: number } | null;
      return {
        expenses: res?.expenses || [],
        totals: { total: res?.total || 0, reimbursable: res?.reimbursable || 0, billable: res?.billable || 0, approved: res?.approved || 0 },
      };
    },
  });
  const expenses = data?.expenses || [];
  const totals = data?.totals || { total: 0, reimbursable: 0, billable: 0, approved: 0 };

  async function add() {
    setError('');
    if (!form.engagementId || !form.description.trim() || !form.amount) {
      setError('Engagement, description and amount are required'); return;
    }
    const r = await lensRun('consulting', 'expense-create', {
      engagementId: form.engagementId, description: form.description.trim(),
      category: form.category.trim(), amount: Number(form.amount), reimbursable: form.reimbursable,
      billable: form.billable,
    });
    if (!r.data?.ok) { setError(r.data?.message || r.data?.error || 'Failed to add expense'); return; }
    setForm({ engagementId: '', description: '', category: '', amount: '', reimbursable: true, billable: false });
    await refetch();
  }
  async function cycleStatus(exp: Expense) {
    const idx = NEXT_STATUS.indexOf(exp.status);
    const next = idx >= 0 && idx < NEXT_STATUS.length - 1 ? NEXT_STATUS[idx + 1] : 'approved';
    if (!(await act('expense-update', { id: exp.id, status: next }))) return;
    await refetch();
  }
  async function reject(exp: Expense) {
    if (!(await act('expense-update', { id: exp.id, status: 'rejected' }))) return;
    await refetch();
  }
  async function del(id: string) {
    if (!(await act('expense-delete', { id }))) return;
    await refetch();
  }

  if (isLoading) return <div className="flex justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <div role="alert" className="text-sm text-rose-300">{loadError instanceof Error ? loadError.message : 'Could not load expenses'}</div>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        {([['Total', totals.total, 'text-zinc-100'], ['Reimbursable', totals.reimbursable, 'text-amber-400'], ['Billable to client', totals.billable, 'text-sky-400'], ['Approved', totals.approved, 'text-emerald-400']] as const).map(([l, v, c]) => (
          <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2 text-center">
            <p className={`text-base font-bold ${c}`}>${v.toLocaleString()}</p>
            <p className="text-[10px] text-zinc-400 uppercase tracking-wide">{l}</p>
          </div>
        ))}
      </div>

      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 flex flex-wrap gap-1.5 items-center">
        <select aria-label="Engagement" value={form.engagementId} onChange={e => setForm({ ...form, engagementId: e.target.value })}
          className="min-h-11 flex-1 min-w-[120px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200">
          <option value="">Engagement…</option>
          {engagements.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="description"
          className="flex-1 min-w-[110px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} placeholder="category"
          className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="$ amount"
          className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <label className="flex items-center gap-1 text-[11px] text-zinc-400">
          <input type="checkbox" checked={form.reimbursable} onChange={e => setForm({ ...form, reimbursable: e.target.checked })} />
          reimb.
        </label>
        <label className="flex items-center gap-1 text-[11px] text-zinc-400">
          <input type="checkbox" checked={form.billable} onChange={e => setForm({ ...form, billable: e.target.checked })} />
          billable to client
        </label>
        <button onClick={add}
          className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1">
          <Plus className="w-3 h-3" />Add
        </button>
      </div>
      {error && <p className="text-[11px] text-rose-400">{error}</p>}

      <ul className="space-y-1.5">
        {expenses.length === 0 && <li className="text-xs text-zinc-400 italic py-3 text-center">No expenses logged.</li>}
        {expenses.map(exp => (
          <li key={exp.id} className="group bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2 flex items-center gap-2">
            <Receipt className="w-4 h-4 text-indigo-400 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-zinc-100 truncate">{exp.description}</p>
              <p className="text-[10px] text-zinc-400">{exp.engagementName}{engagements.some(e => e.id === exp.engagementId) ? '' : ' (deleted)'} · {exp.category} · {exp.date}{exp.reimbursable ? ' · reimbursable' : ''}{exp.billable ? ' · billable to client' : ''}</p>
            </div>
            <span className="text-sm font-bold text-zinc-100">${exp.amount.toLocaleString()}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold uppercase ${STATUS_COLOR[exp.status] || 'text-zinc-400 bg-zinc-800'}`}>{exp.status}</span>
            {exp.status !== 'reimbursed' && exp.status !== 'rejected' && (
              <button onClick={() => cycleStatus(exp)} aria-label="Advance status" className="text-zinc-400 hover:text-emerald-400"><Check className="w-3.5 h-3.5" /></button>
            )}
            {exp.status === 'pending' && (
              <button onClick={() => reject(exp)} className="text-[10px] text-rose-400 hover:text-rose-300">reject</button>
            )}
            <StickyDeleteConfirm onConfirm={() => { void del(exp.id); }} armLabel={<Trash2 className="w-3.5 h-3.5" />} armAriaLabel={`Delete expense ${exp.description}`} confirmAriaLabel={`Confirm delete expense ${exp.description}`} className="opacity-0 group-hover:opacity-100 text-rose-400" />
          </li>
        ))}
      </ul>
    </div>
  );
}
