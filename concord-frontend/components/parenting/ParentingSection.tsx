'use client';

/**
 * ParentingSection — Huckleberry 2026-shape baby-care tracker. Owns the
 * child roster + active-child state; panels hydrate via lensRun().
 * Not medical advice.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Baby, Plus, ListChecks, Moon, TrendingUp, Sparkles, Loader2,
  CalendarClock, Timer, Lightbulb, CalendarPlus, Users, ClipboardList, Syringe,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { PgTodayPanel } from './PgTodayPanel';
import { PgSleepPanel } from './PgSleepPanel';
import { PgSchedulePanel } from './PgSchedulePanel';
import { PgGrowthPanel } from './PgGrowthPanel';
import { PgGrowthChartPanel } from './PgGrowthChartPanel';
import { PgMilestonesPanel } from './PgMilestonesPanel';
import { PgTimersPanel } from './PgTimersPanel';
import { PgInsightsPanel } from './PgInsightsPanel';
import { PgAppointmentsPanel } from './PgAppointmentsPanel';
import { PgCaregiversPanel } from './PgCaregiversPanel';
import { PgCarePanel } from './PgCarePanel';
import { PgImmunizationsPanel } from './PgImmunizationsPanel';

interface Child { id: string; name: string; birthDate: string; sex: string; ageDisplay: string; ageMonths: number; vaccinesReceived?: string[]; shared?: boolean }
type TabId = 'today' | 'timers' | 'sleep' | 'schedule' | 'growth' | 'milestones' | 'care' | 'immunizations' | 'insights' | 'appointments' | 'caregivers';
const TABS: { id: TabId; label: string; icon: typeof Baby }[] = [
  { id: 'today', label: 'Today', icon: ListChecks },
  { id: 'timers', label: 'Timers', icon: Timer },
  { id: 'sleep', label: 'Sleep', icon: Moon },
  { id: 'schedule', label: 'Schedule', icon: CalendarClock },
  { id: 'growth', label: 'Growth', icon: TrendingUp },
  { id: 'milestones', label: 'Milestones', icon: Sparkles },
  { id: 'care', label: 'Care Log', icon: ClipboardList },
  { id: 'immunizations', label: 'Immunizations', icon: Syringe },
  { id: 'insights', label: 'Insights', icon: Lightbulb },
  { id: 'appointments', label: 'Appointments', icon: CalendarPlus },
  { id: 'caregivers', label: 'Caregivers', icon: Users },
];

export function ParentingSection() {
  const [children, setChildren] = useState<Child[]>([]);
  const [childQuery, setChildQuery] = useState('');
  const [activeChild, setActiveChild] = useState<string>('');
  const [tab, setTab] = useState<TabId>('today');
  const [growthTick, setGrowthTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', birthDate: '', sex: '' });

  const refreshChildren = useCallback(async () => {
    const r = await lensRun('parenting', 'child-list', {});
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load children.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    const list: Child[] = r.data?.result?.children || [];
    setChildren(list);
    setActiveChild((prev) => (list.some((c) => c.id === prev) ? prev : list[0]?.id || ''));
    setLoading(false);
  }, []);

  useEffect(() => { void refreshChildren(); }, [refreshChildren]);

  const addChild = async () => {
    if (!form.name.trim()) { setError('Child name is required.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.birthDate)) { setError('Pick a birth date.'); return; }
    const r = await lensRun('parenting', 'child-add', {
      name: form.name.trim(), birthDate: form.birthDate, sex: form.sex,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ name: '', birthDate: '', sex: '' });
    setError(null);
    await refreshChildren();
  };

  const delChild = async (id: string) => {
    await lensRun('parenting', 'child-delete', { id });
    await refreshChildren();
  };

  const [editingChild, setEditingChild] = useState<Child | null>(null);
  const startEditChild = (c: Child) => {
    setEditingChild(c);
    setForm({ name: c.name, birthDate: c.birthDate, sex: c.sex });
    setError(null);
  };
  const cancelEditChild = () => {
    setEditingChild(null);
    setForm({ name: '', birthDate: '', sex: '' });
  };
  const saveChild = async () => {
    if (!editingChild) return;
    if (!form.name.trim()) { setError('Child name is required.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.birthDate)) { setError('Pick a birth date.'); return; }
    const r = await lensRun('parenting', 'child-update', {
      id: editingChild.id, name: form.name.trim(), birthDate: form.birthDate, sex: form.sex,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    cancelEditChild();
    setError(null);
    await refreshChildren();
  };

  const cq = childQuery.trim().toLowerCase();
  const visibleChildren = cq
    ? children.filter((c) => c.name.toLowerCase().includes(cq))
    : children;

  return (
    <div className="rounded-2xl border border-[#A9C9BA] bg-[#FBF6EA] overflow-hidden">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-[#A9C9BA] bg-gradient-to-r from-rose-600/15 to-transparent">
        <Baby className="w-5 h-5 text-rose-400" />
        <h2 className="text-sm font-bold text-[#1C1C1A]">Baby Care</h2>
        <span className="text-[11px] text-[#4F5A54]">Not medical advice</span>
      </header>

      {error && <div className="mx-4 mt-3 text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {loading ? (
        <div className="flex items-center justify-center py-6 text-[#4F5A54]"><Loader2 className="w-4 h-4 animate-spin" /></div>
      ) : loadError ? (
        <div className="p-4"><ErrorState message={loadError} onRetry={refreshChildren} /></div>
      ) : (
        <>
          {/* Child roster */}
          <div className="px-4 py-3 border-b border-[#A9C9BA] space-y-2">
            {children.length > 1 && (
              <input value={childQuery} onChange={(e) => setChildQuery(e.target.value)} placeholder="Search children…"
                aria-label="Search children"
                className="w-full bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {children.length > 0 && visibleChildren.length === 0 && (
                <span className="text-[11px] text-[#4F5A54] italic">No children match &ldquo;{childQuery.trim()}&rdquo;.</span>
              )}
              {visibleChildren.map((c) => (
                <span key={c.id} className={cn('flex items-center gap-1.5 text-[11px] pl-2.5 pr-1.5 py-1 rounded-lg',
                  activeChild === c.id ? 'bg-rose-600 text-white' : 'bg-[#E6EFE6] text-[#1C1C1A]')}>
                  <button type="button" onClick={() => setActiveChild(c.id)}>{c.name} · {c.ageDisplay}{c.shared ? ' · shared' : ''}</button>
                  {!c.shared && (
                    <button type="button" onClick={() => startEditChild(c)} aria-label={`Edit ${c.name}`} className="text-[#1C1C1A] hover:text-white text-[10px] underline">
                      Edit
                    </button>
                  )}
                  {!c.shared && (
                    <StickyDeleteConfirm onConfirm={() => delChild(c.id)} armLabel="×" armAriaLabel={`Remove ${c.name}`} confirmAriaLabel={`Confirm remove ${c.name}`} className="text-[#1C1C1A] hover:text-rose-200" />
                  )}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input placeholder="Child name" aria-label="Child name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
              <input type="date" aria-label="Birth date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })}
                className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
              <select aria-label="Boy or girl, for growth percentiles" value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}
                className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]">
                <option value="">Not set</option>
                <option value="boy">Boy</option>
                <option value="girl">Girl</option>
              </select>
              <button type="button" onClick={editingChild ? saveChild : addChild}
                className="flex items-center justify-center gap-1 bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium rounded-lg">
                <Plus className="w-3.5 h-3.5" /> {editingChild ? 'Save child' : 'Add child'}
              </button>
            </div>
            {editingChild && (
              <div className="flex items-center gap-2 text-[11px] text-rose-300">
                <span>Editing {editingChild.name} — Save child updates the record in place.</span>
                <button type="button" onClick={cancelEditChild} className="text-[#4F5A54] underline hover:text-[#1C1C1A]">Cancel</button>
              </div>
            )}
          </div>

          {!activeChild ? (
            <p className="text-[11px] text-[#4F5A54] italic px-4 py-8 text-center">Add a child to start tracking.</p>
          ) : (
            <>
              <nav className="flex gap-1 px-2 pt-2 border-b border-[#A9C9BA] overflow-x-auto">
                {TABS.map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button key={t.id} type="button" onClick={() => setTab(t.id)}
                      className={cn('flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-rose-500',
                        active ? 'bg-[#FBF6EA] text-rose-300 border-x border-t border-[#A9C9BA]' : 'text-[#4F5A54] hover:text-[#1C1C1A]')}>
                      <Icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </nav>
              <div className="p-4">
                {tab === 'today' && <PgTodayPanel childId={activeChild} />}
                {tab === 'timers' && <PgTimersPanel childId={activeChild} />}
                {tab === 'sleep' && <PgSleepPanel childId={activeChild} />}
                {tab === 'schedule' && <PgSchedulePanel childId={activeChild} />}
                {tab === 'growth' && (
                  <div className="space-y-5">
                    <PgGrowthPanel childId={activeChild} onRecorded={() => setGrowthTick((n) => n + 1)} />
                    <PgGrowthChartPanel childId={activeChild} refreshTick={growthTick} />
                  </div>
                )}
                {tab === 'milestones' && <PgMilestonesPanel childId={activeChild} />}
                {tab === 'care' && <PgCarePanel childId={activeChild} />}
                {tab === 'immunizations' && (() => {
                  const child = children.find((c) => c.id === activeChild);
                  return child
                    ? <PgImmunizationsPanel child={child} onRecorded={(names) => {
                        setChildren((prev) => prev.map((c) => c.id === child.id ? { ...c, vaccinesReceived: names } : c));
                      }} />
                    : <p className="text-[11px] text-[#4F5A54] italic py-8 text-center">Select a child first.</p>;
                })()}
                {tab === 'insights' && <PgInsightsPanel childId={activeChild} />}
                {tab === 'appointments' && <PgAppointmentsPanel childId={activeChild} />}
                {tab === 'caregivers' && <PgCaregiversPanel childId={activeChild} />}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
