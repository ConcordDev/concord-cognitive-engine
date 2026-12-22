'use client';

/**
 * RecurringTemplates — Sweepy-shape recurring task templates by frequency.
 * Real CRUD against household.task-template-create / -list / -delete and
 * task-template-spawn, which materialises a template into a live chore task.
 */

import { useCallback, useEffect, useState } from 'react';
import { Repeat, Plus, Trash2, Loader2, Zap } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { choreFromTemplate, type ChoreData } from './chore-model';
import { cn } from '@/lib/utils';

interface Template {
  id: string; name: string; frequency: string; room: string | null;
  assignee: string | null; effort: string; notes: string; lastSpawnedAt: string | null;
}

const FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const;
const EFFORTS = ['light', 'medium', 'heavy'] as const;

export function RecurringTemplates() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [spawned, setSpawned] = useState<string | null>(null);
  const choreStore = useLensData<ChoreData>('household', 'Chore', { noSeed: true });
  const [form, setForm] = useState({ name: '', frequency: 'weekly', room: '', assignee: '', effort: 'medium' });

  const refresh = useCallback(async () => {
    const r = await lensRun<{ templates: Template[] }>('household', 'task-template-list', {});
    if (r.data?.ok) setTemplates(r.data.result?.templates || []);
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function add() {
    if (!form.name.trim()) return;
    setBusy(true);
    await lensRun('household', 'task-template-create', {
      name: form.name.trim(), frequency: form.frequency,
      room: form.room.trim() || undefined, assignee: form.assignee.trim() || undefined, effort: form.effort,
    });
    setForm({ ...form, name: '', room: '', assignee: '' });
    setBusy(false);
    await refresh();
  }
  async function del(id: string) {
    await lensRun('household', 'task-template-delete', { id });
    await refresh();
  }
  async function spawn(t: Template) {
    // A template becomes a normal chore, the same record Chore Management shows.
    const chore = choreFromTemplate(t);
    await choreStore.create({ title: chore.title, data: chore.data as unknown as ChoreData, meta: chore.meta });
    setSpawned(`"${t.name}" added to your chores`);
    setTimeout(() => setSpawned(null), 4000);
    await refresh();
  }

  if (loading) return <div className="flex items-center justify-center py-6 text-[#4F5A54]"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Repeat className="w-4 h-4 text-cyan-400" />
        <h3 className="text-sm font-bold text-[#1C1C1A]">Recurring Task Templates</h3>
        <span className="text-[11px] text-[#4F5A54]">{templates.length}</span>
      </div>

      <div className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg p-2.5 mb-3 flex gap-1.5 flex-wrap">
        <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter') void add(); }} placeholder="Template name"
          className="flex-1 min-w-[120px] bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-xs text-[#1C1C1A]" />
        <select value={form.frequency} onChange={e => setForm({ ...form, frequency: e.target.value })}
          className="bg-[#FBF6EA] border border-[#A9C9BA] rounded px-1.5 py-1 text-xs text-[#1C1C1A]">
          {FREQUENCIES.map(f => <option key={f} value={f}>{f}</option>)}
        </select>
        <input value={form.room} onChange={e => setForm({ ...form, room: e.target.value })} placeholder="Room"
          className="w-24 bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-xs text-[#1C1C1A]" />
        <input value={form.assignee} onChange={e => setForm({ ...form, assignee: e.target.value })} placeholder="Who"
          className="w-20 bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-xs text-[#1C1C1A]" />
        <select value={form.effort} onChange={e => setForm({ ...form, effort: e.target.value })}
          className="bg-[#FBF6EA] border border-[#A9C9BA] rounded px-1.5 py-1 text-xs text-[#1C1C1A]">
          {EFFORTS.map(ef => <option key={ef} value={ef}>{ef}</option>)}
        </select>
        <button onClick={add} disabled={busy || !form.name.trim()}
          className="px-2.5 py-1 text-xs rounded bg-cyan-700 hover:bg-cyan-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1">
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}Add
        </button>
      </div>

      {spawned && <p className="mb-2 text-[11px] text-emerald-400 bg-emerald-950/40 border border-emerald-800/50 rounded px-2 py-1">{spawned}</p>}

      {templates.length === 0 ? (
        <p className="text-xs text-[#4F5A54] italic">No data yet — define a recurring task template above, then spawn it as a chore.</p>
      ) : (
        <ul className="space-y-1">
          {templates.map(t => (
            <li key={t.id} className="group flex items-center gap-2 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#1C1C1A] truncate">{t.name}</p>
                <p className="text-[10px] text-[#4F5A54]">
                  <span className="text-cyan-400">{t.frequency}</span>
                  {t.room ? ` · ${t.room}` : ''}{t.assignee ? ` · ${t.assignee}` : ''} · {t.effort}
                  
                </p>
              </div>
              <button onClick={() => spawn(t)} title="Add as a chore"
                className={cn('px-2 py-1 text-[11px] rounded inline-flex items-center gap-1',
                  'bg-cyan-700/40 hover:bg-cyan-600 text-cyan-200 hover:text-white')}>
                <Zap className="w-3 h-3" />Spawn
              </button>
              <button onClick={() => del(t.id)} className="opacity-0 group-hover:opacity-100 text-rose-400" aria-label="Delete">
                <Trash2 className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
