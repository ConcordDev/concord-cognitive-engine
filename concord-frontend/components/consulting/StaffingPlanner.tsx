'use client';

/**
 * StaffingPlanner — manage consultants and allocate their hours across
 * engagements per week, flagging overbooking. Wires
 * consulting.consultant-create / consultant-delete / allocation-create /
 * allocation-delete / staffing-plan.
 */

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Users, Loader2, Trash2, Plus, AlertTriangle } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { ChartKit } from '@/components/viz';

interface WeekRow { week: string; hours: number; capacity: number; utilizationPct: number; overbooked: boolean }
interface PlanRow { consultantId: string; name: string; role: string; weeklyCapacity: number; byWeek: WeekRow[] }
interface Allocation { id: string; consultantId: string; engagementId: string; week: string; hours: number; consultantName: string; engagementName: string }
interface EngagementOption { id: string; name: string }

// The current ISO week as a real default value (e.g. 2026-W21) — the field
// must never show an example that reads as a value while actually empty.
function currentIsoWeek(): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function StaffingPlanner({ engagements }: { engagements: EngagementOption[] }) {
  const [cForm, setCForm] = useState({ name: '', role: '', weeklyCapacity: '', costRate: '' });
  const [aForm, setAForm] = useState(() => ({ consultantId: '', engagementId: '', week: currentIsoWeek(), hours: '' }));
  const [error, setError] = useState('');
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [pickProject, setPickProject] = useState('');
  const [memberMsg, setMemberMsg] = useState('');
  useEffect(() => {
    void lensRun('projects', 'project-list', {}).then((r) => {
      const list = (r.data?.result as { projects?: { id: string; name: string }[] } | null)?.projects || [];
      setProjects(list);
    });
  }, []);
  async function addProjectMembers() {
    if (!pickProject) return;
    const r = await lensRun('consulting', 'staffing-from-project', { projectId: pickProject });
    if (r.data?.ok === false) { setMemberMsg(r.data?.message || r.data?.error || 'Could not read that project.'); return; }
    const res = r.data?.result as { added: unknown[]; alreadyOnRoster: number };
    setMemberMsg(`${res.added.length} added to the roster; ${res.alreadyOnRoster} already there.`);
    await refetch();
  }

  const { data, isLoading, isError, error: loadError, refetch } = useQuery({
    queryKey: ['consulting', 'staffing'],
    queryFn: async () => {
    const r = await lensRun('consulting', 'staffing-plan', {});
      if (!r.data?.ok) throw new Error(r.data?.message || r.data?.error || 'Could not load staffing plan');
    const res = r.data?.result as { rows?: PlanRow[]; allocations?: Allocation[] } | null;
      return { rows: res?.rows || [], allocations: res?.allocations || [] };
    },
  });
  const rows = data?.rows || [];
  const allocations = data?.allocations || [];

  async function addConsultant() {
    if (!cForm.name.trim()) return;
    if (!(await act('consultant-create', {
      name: cForm.name.trim(), role: cForm.role.trim(),
      weeklyCapacity: cForm.weeklyCapacity ? Number(cForm.weeklyCapacity) : 40,
      costRate: cForm.costRate ? Number(cForm.costRate) : 0,
    }))) return;
    setCForm({ name: '', role: '', weeklyCapacity: '', costRate: '' });
    await refetch();
  }
  async function delConsultant(id: string) {
    if (!(await act('consultant-delete', { id }))) return;
    await refetch();
  }
  async function addAllocation() {
    setError('');
    if (!aForm.consultantId || !aForm.engagementId || !aForm.week.trim() || !aForm.hours) {
      setError('All allocation fields are required'); return;
    }
    const r = await lensRun('consulting', 'allocation-create', {
      consultantId: aForm.consultantId, engagementId: aForm.engagementId,
      week: aForm.week.trim(), hours: Number(aForm.hours),
    });
    if (!r.data?.ok) { setError(r.data?.message || r.data?.error || 'Allocation failed'); return; }
    setAForm({ consultantId: '', engagementId: '', week: currentIsoWeek(), hours: '' });
    await refetch();
  }
  async function delAllocation(id: string) {
    if (!(await act('allocation-delete', { id }))) return;
    await refetch();
  }

  if (isLoading) return <div className="flex justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <div role="alert" className="text-sm text-rose-300">{loadError instanceof Error ? loadError.message : 'Could not load staffing plan'}</div>;

  // Build a per-week chart: one row per week, one series column per consultant.
  const weekSet = new Set<string>();
  rows.forEach(r => r.byWeek.forEach(w => weekSet.add(w.week)));
  const weeks = Array.from(weekSet).sort();
  const chartData = weeks.map(week => {
    const rec: Record<string, unknown> = { week };
    rows.forEach(r => {
      const w = r.byWeek.find(x => x.week === week);
      rec[r.consultantId] = w ? w.utilizationPct : 0;
    });
    return rec;
  });
  const chartSeries = rows.map(r => ({ key: r.consultantId, label: r.name }));

  return (
    <div className="space-y-3">
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 flex flex-wrap gap-1.5">
        <input value={cForm.name} onChange={e => setCForm({ ...cForm, name: e.target.value })} placeholder="Consultant name"
          className="flex-1 min-w-[120px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={cForm.role} onChange={e => setCForm({ ...cForm, role: e.target.value })} placeholder="role"
          className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={cForm.weeklyCapacity} onChange={e => setCForm({ ...cForm, weeklyCapacity: e.target.value })} placeholder="cap h/wk"
          className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={cForm.costRate} onChange={e => setCForm({ ...cForm, costRate: e.target.value })} placeholder="$cost/h"
          className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <button onClick={addConsultant} disabled={!cForm.name.trim()}
          className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40">Add Consultant</button>
      </div>

      {projects.length > 0 && (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 flex flex-wrap items-center gap-1.5">
          <select aria-label="Project to take people from" value={pickProject} onChange={e => setPickProject(e.target.value)}
            className="min-h-11 flex-1 min-w-[140px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200">
            <option value="">Add the people on a project…</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button onClick={() => { void addProjectMembers(); }} disabled={!pickProject}
            className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40">Add project members</button>
          {memberMsg && <span role="status" className="text-[11px] text-zinc-300">{memberMsg}</span>}
        </div>
      )}

      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 flex flex-wrap gap-1.5">
        <select aria-label="Consultant" value={aForm.consultantId} onChange={e => setAForm({ ...aForm, consultantId: e.target.value })}
          className="min-h-11 flex-1 min-w-[110px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200">
          <option value="">Consultant…</option>
          {rows.map(r => <option key={r.consultantId} value={r.consultantId}>{r.name}</option>)}
        </select>
        <select aria-label="Engagement" value={aForm.engagementId} onChange={e => setAForm({ ...aForm, engagementId: e.target.value })}
          className="min-h-11 flex-1 min-w-[110px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200">
          <option value="">Engagement…</option>
          {engagements.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <input value={aForm.week} onChange={e => setAForm({ ...aForm, week: e.target.value })} placeholder="week (YYYY-Www)" aria-label="Week"
          className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <input value={aForm.hours} onChange={e => setAForm({ ...aForm, hours: e.target.value })} placeholder="hours"
          className="w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <button onClick={addAllocation}
          className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1">
          <Plus className="w-3 h-3" />Allocate
        </button>
      </div>
      {error && <p className="text-[11px] text-rose-400">{error}</p>}

      {chartData.length > 0 && (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3">
          <p className="text-[10px] text-zinc-400 uppercase mb-2">Weekly Utilization %</p>
          <ChartKit kind="bar" data={chartData} xKey="week" series={chartSeries} height={160} />
        </div>
      )}

      <div className="space-y-1.5">
        {rows.length === 0 && <p className="text-xs text-zinc-400 italic py-3 text-center">No consultants yet.</p>}
        {rows.map(row => (
          <div key={row.consultantId} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
            <div className="group flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-100 truncate">{row.name} · <span className="text-zinc-400">{row.role}</span></p>
                <p className="text-[10px] text-zinc-400">{row.weeklyCapacity}h/wk capacity · {row.byWeek.length} weeks planned</p>
              </div>
              <button onClick={() => delConsultant(row.consultantId)} aria-label="Delete consultant"
                className="opacity-0 group-hover:opacity-100 text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
            {row.byWeek.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {row.byWeek.map(w => (
                  <span key={w.week}
                    className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${w.overbooked ? 'bg-rose-500/15 text-rose-400' : 'bg-zinc-800 text-zinc-300'}`}>
                    <span className="rl-lamp mr-1" data-on={w.utilizationPct > 100 ? 'stop' : w.utilizationPct >= 85 ? 'warn' : 'go'} aria-hidden="true" />
                    {w.overbooked && <AlertTriangle className="w-2.5 h-2.5 inline mr-0.5" />}
                    {w.week}: {w.hours}/{w.capacity}h ({w.utilizationPct}%)
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {allocations.length > 0 && (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5">
          <p className="text-[10px] text-zinc-400 uppercase mb-1.5">Allocations</p>
          <ul className="space-y-1">
            {allocations.map(a => (
              <li key={a.id} className="group flex items-center gap-2 text-[11px] text-zinc-300">
                <span className="flex-1 truncate">{a.consultantName} → {a.engagementName}{engagements.some(e => e.id === a.engagementId) ? '' : ' (deleted engagement)'} · {a.week} · {a.hours}h</span>
                <StickyDeleteConfirm onConfirm={() => { void delAllocation(a.id); }} armLabel={<Trash2 className="w-3 h-3" />} armAriaLabel={`Remove allocation ${a.consultantName} ${a.week}`} confirmAriaLabel={`Confirm remove allocation ${a.consultantName} ${a.week}`} className="opacity-0 group-hover:opacity-100 text-rose-400" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
