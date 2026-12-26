'use client';

/**
 * HouseholdActionPanel — Tody + Sweepy-shape home workbench. Surfaces
 * generateGroceryList / choreRotation / maintenanceDue / weeklySummary +
 * mint/agent.
 */

import { readAgentReply } from '@/lib/agent-reply';
import { useState } from 'react';
import {
  Home, ShoppingCart, ListChecks, Wrench, Calendar,
  Sparkles, Wand2,
  Loader2, Check, AlertTriangle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, apiHelpers } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePipe } from '@/components/panel-polish';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('household', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) {
    return data.result as MacroEnvelope<T>;
  }
  return data as MacroEnvelope<T>;
}

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'grocery' | 'chores' | 'maintenance' | 'summary' | 'mint' | 'agent';

function pickMessage(e: unknown): string {
  const ax = e as { response?: { data?: { error?: string } }; message?: string };
  return ax?.response?.data?.error ?? ax?.message ?? 'request failed';
}

// Shapes EXACTLY match the household.* handler returns (server/domains/household.js).
interface GroceryResult {
  list?: Array<{ name: string; quantity: number; unit?: string; category?: string }>;
  uniqueItems?: number;
  mealsPlanned?: number;
}
interface ChoreResult {
  assignments?: Array<{ chore: string; assignee: string; frequency?: string; previousAssignee?: string | null }>;
  totalChores?: number;
  strategy?: string;
}
interface MaintResult {
  overdue?: Array<{ name: string; nextDueDate?: string | null; daysOverdue?: number | null }>;
  overdueCount?: number;
  upcomingCount?: number;
}
interface SummaryResult {
  choresCompleted?: number;
  totalChores?: number;
  choreCompletionRate?: number;
  mealsPlanned?: number;
  maintenanceDueSoon?: string[];
}

export function HouseholdActionPanel() {
  const [meals, setMeals] = useState('');
  const [chores, setChores] = useState('');
  const [members, setMembers] = useState('');

  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [groceryResult, setGroceryResult] = useState<GroceryResult | null>(null);
  const [choreResult, setChoreResult] = useState<ChoreResult | null>(null);
  const [maintResult, setMaintResult] = useState<MaintResult | null>(null);
  const [summaryResult, setSummaryResult] = useState<SummaryResult | null>(null);
  const [mintedDtuId, setMintedDtuId] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string | null>(null);

  const ok = (t: string) => setFeedback({ kind: 'ok', text: t });
  const err = (t: string) => setFeedback({ kind: 'err', text: t });

  const pipe = usePipe();

  // Parse each meal line as "Recipe: ingredient, ingredient" (ingredients
  // optional). This is what the handler aggregates into the grocery list.
  function parseMealPlan(): Array<{ recipe: string; meal: string; ingredients: Array<{ name: string; quantity: number; unit: string }> }> {
    return meals.split('\n').map(l => l.trim()).filter(Boolean).map(line => {
      const [recipe, rest] = line.split(':');
      const ingredients = (rest || '').split(',').map(s => s.trim()).filter(Boolean)
        .map(name => ({ name, quantity: 1, unit: '' }));
      return { recipe: (recipe || line).trim(), meal: (recipe || line).trim(), ingredients };
    });
  }

  async function actGrocery() {
    const mealPlan = parseMealPlan();
    if (!mealPlan.length) { err('Add meals.'); return; }
    setBusy('grocery'); setFeedback(null);
    try { const r = await callMacro<GroceryResult>('generateGroceryList', { mealPlan }); if (r.ok && r.result) { setGroceryResult(r.result); const n = r.result.list?.length ?? 0; pipe.publish('household.grocery', r.result, { label: `${n} items` }); ok(n > 0 ? `${n} grocery items.` : 'No ingredients — add "Recipe: egg, milk".'); } else err(r.error ?? 'grocery failed'); }
    catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actChores() {
    const c = chores.split('\n').map(s => s.trim()).filter(Boolean);
    const m = members.split('\n').map(s => s.trim()).filter(Boolean);
    if (!c.length || !m.length) { err('Add chores + members.'); return; }
    setBusy('chores'); setFeedback(null);
    try { const r = await callMacro<ChoreResult>('choreRotation', { chores: c.map(name => ({ name })), members: m, strategy: 'round-robin' }); if (r.ok && r.result) { setChoreResult(r.result); const n = r.result.assignments?.length ?? 0; pipe.publish('household.chores', r.result, { label: `${n} rotated` }); ok(`${n} chores rotated.`); } else err(r.error ?? 'chores failed'); }
    catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMaintenance() {
    setBusy('maintenance'); setFeedback(null);
    // Derive real maintenance items from the chores textarea (one per line);
    // no lastServiceDate → handler flags each "never-serviced" (overdue).
    const items = chores.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
    if (!items.length) { err('Add maintenance items in the Chores box (one per line).'); return; }
    try { const r = await callMacro<MaintResult>('maintenanceDue', { maintenanceItems: items, lookaheadDays: 30 }); if (r.ok && r.result) { setMaintResult(r.result); pipe.publish('household.maint', r.result, { label: `${r.result.overdueCount ?? 0} overdue` }); ok(`${r.result.overdueCount ?? 0} overdue.`); } else err(r.error ?? 'maintenance failed'); }
    catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actSummary() {
    setBusy('summary'); setFeedback(null);
    const choreItems = chores.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
    const mealPlan = parseMealPlan();
    try { const r = await callMacro<SummaryResult>('weeklySummary', { chores: choreItems, mealPlan }); if (r.ok && r.result) { setSummaryResult(r.result); pipe.publish('household.summary', r.result, { label: `${r.result.choresCompleted}/${r.result.totalChores} chores` }); ok(`${r.result.choresCompleted}/${r.result.totalChores} chores done.`); } else err(r.error ?? 'summary failed'); }
    catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMint() {
    setBusy('mint'); setFeedback(null);
    try {
      const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Household — week of ${new Date().toISOString().slice(0, 10)}`, tags: ['household', 'week'], source: 'household:week:mint', meta: { visibility: 'private', consent: { allowCitations: false }, household: { meals: meals.split('\n').filter(Boolean), grocery: groceryResult, chores: choreResult, maintenance: maintResult, summary: summaryResult } } }, 'knowledge', ['private']) });
      const id = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
      if (id) { setMintedDtuId(id); pipe.publish('household.mintedDtuId', id, { label: `Week DTU ${id.slice(0, 8)}…` }); ok(`Week DTU ${id.slice(0, 8)}…`); } else err('No DTU id.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actAgent() {
    setBusy('agent'); setFeedback(null); setAgentReply(null);
    try {
      const task = `Household state: ${members.split('\n').filter(Boolean).length} members, ${chores.split('\n').filter(Boolean).length} chores. ${maintResult ? `${maintResult.overdueCount} overdue maintenance.` : ''} ${summaryResult ? `${summaryResult.choresCompleted}/${summaryResult.totalChores} chores done this week.` : ''} Suggest the single weekly meeting agenda item that would most reduce household friction. Plain text.`;
      const r = await api.post('/api/lens/run', { domain: 'chat_agent', name: 'do', input: { task, maxTurns: 3 } });
      const reply = readAgentReply(r.data);
      if (reply.ok) { setAgentReply(reply.text); ok('Meeting topic ready.'); } else err(reply.reason);
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }

  const actions = [
    { id: 'grocery' as ActionId, label: 'Grocery', desc: 'generateGroceryList from meals', icon: ShoppingCart, accent: '#22c55e', handler: actGrocery },
    { id: 'chores' as ActionId, label: 'Chores', desc: 'choreRotation weekly', icon: ListChecks, accent: '#8b5cf6', handler: actChores },
    { id: 'maintenance' as ActionId, label: 'Maintain', desc: 'maintenanceDue overdue tasks', icon: Wrench, accent: '#f97316', handler: actMaintenance },
    { id: 'summary' as ActionId, label: 'Summary', desc: 'weeklySummary metrics', icon: Calendar, accent: '#06b6d4', handler: actSummary },
    { id: 'mint' as ActionId, label: mintedDtuId ? 'Saved' : 'Mint', desc: mintedDtuId ? `${mintedDtuId.slice(0, 8)}…` : 'Private week DTU', icon: Sparkles, accent: '#3b82f6', handler: actMint },
    { id: 'agent' as ActionId, label: 'Meeting', desc: 'Agent: weekly meeting topic', icon: Wand2, accent: '#eab308', handler: actAgent },
  ];

  return (
    <div className="rounded-lg border border-teal-500/20 bg-[#FBF6EA] p-3 space-y-3">
      <header className="flex items-center gap-2 border-b border-teal-500/10 pb-2">
        <Home className="h-4 w-4 text-teal-400" />
        <h3 className="text-sm font-semibold text-white">Household workbench</h3>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div><label className="text-[10px] uppercase tracking-wider text-[#4F5A54] font-semibold mb-1 block">Meals — &quot;Recipe: ingredients&quot;</label><textarea value={meals} onChange={(e) => setMeals(e.target.value)} rows={5} placeholder={'Tacos: beef, tortilla, cheese\nSalad: lettuce, tomato'} className="w-full bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-[11px] text-teal-200 font-mono focus:outline-none focus:ring-2 focus:ring-teal-400/40 resize-none" /></div>
        <div><label className="text-[10px] uppercase tracking-wider text-[#4F5A54] font-semibold mb-1 block">Chores / maintenance (per line)</label><textarea value={chores} onChange={(e) => setChores(e.target.value)} rows={5} className="w-full bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-[11px] text-teal-200 font-mono focus:outline-none focus:ring-2 focus:ring-teal-400/40 resize-none" /></div>
        <div><label className="text-[10px] uppercase tracking-wider text-[#4F5A54] font-semibold mb-1 block">Members (one per line)</label><textarea value={members} onChange={(e) => setMembers(e.target.value)} rows={5} className="w-full bg-[#FBF6EA] border border-[#A9C9BA] rounded px-2 py-1 text-[11px] text-teal-200 font-mono focus:outline-none focus:ring-2 focus:ring-teal-400/40 resize-none" /></div>
      </div>


      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2">
        {actions.map(a => {
          const Icon = a.icon; const isBusy = busy === a.id;
          return (
            <button key={a.id} type="button" disabled={!!busy} onClick={a.handler}
              className={cn('flex flex-col items-start gap-1.5 p-2.5 rounded-lg text-left border transition-all', 'bg-[#FBF6EA] border-[#A9C9BA] hover:bg-[#E6EFE6] hover:border-[#A9C9BA]', 'disabled:opacity-40 disabled:cursor-not-allowed')}>
              <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ backgroundColor: a.accent + '20', color: a.accent }}>
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
              </div>
              <div className="text-[11px] font-semibold text-[#1C1C1A] leading-tight">{a.label}</div>
              <div className="text-[10px] text-[#4F5A54] leading-tight line-clamp-2">{a.desc}</div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {groceryResult?.list && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5 max-h-40 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">Grocery ({groceryResult.list.length})</div>
            {groceryResult.list.length === 0 && <div className="text-[11px] text-[#4F5A54] italic">No ingredients parsed — use &quot;Recipe: egg, milk&quot; format.</div>}
            {groceryResult.list.slice(0, 10).map((i, idx) => <div key={idx} className="text-[11px] text-[#1C1C1A]">{i.name} <span className="text-[#4F5A54] font-mono">{i.quantity}{i.unit ? ` ${i.unit}` : ''}</span>{i.category && i.category !== 'other' && <span className="text-[#4F5A54]"> · {i.category}</span>}</div>)}
          </div>
        )}
        {choreResult?.assignments && (
          <div className="rounded-md border border-purple-500/30 bg-purple-500/5 p-2.5 max-h-40 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-purple-300 font-semibold">Chores ({choreResult.totalChores} · {choreResult.strategy})</div>
            {choreResult.assignments.slice(0, 10).map((r, i) => <div key={i} className="text-[11px] text-[#1C1C1A] flex justify-between"><span>{r.chore}</span><span className="text-purple-200 font-semibold">{r.assignee}</span></div>)}
          </div>
        )}
        {maintResult?.overdue && (
          <div className="rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5 max-h-40 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-orange-300 font-semibold">Maintenance ({maintResult.overdueCount} overdue)</div>
            {maintResult.overdue.length === 0 && <div className="text-[11px] text-[#4F5A54] italic">Nothing overdue.</div>}
            {maintResult.overdue.slice(0, 6).map((m, i) => <div key={i} className="text-[11px] text-[#1C1C1A] flex justify-between"><span>{m.name}</span><span className={cn('font-mono', (m.daysOverdue ?? 0) > 0 ? 'text-rose-300' : 'text-[#4F5A54]')}>{m.daysOverdue != null ? `+${m.daysOverdue}d` : (m.nextDueDate || 'never')}</span></div>)}
          </div>
        )}
        {summaryResult && (
          <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">Weekly summary</div>
            <div className="text-2xl font-bold text-cyan-300">{summaryResult.choresCompleted}/{summaryResult.totalChores}</div>
            <div className="text-[10px] text-[#4F5A54]">chores · {summaryResult.mealsPlanned} meals planned · {summaryResult.choreCompletionRate}% rate{summaryResult.maintenanceDueSoon && summaryResult.maintenanceDueSoon.length > 0 ? ` · ${summaryResult.maintenanceDueSoon.length} maint due` : ''}</div>
          </div>
        )}
      </div>

      {agentReply && (
        <div className="rounded-md border border-yellow-500/30 bg-yellow-500/5 p-3 max-h-60 overflow-y-auto">
          <div className="flex items-center gap-1.5 text-yellow-400 font-semibold mb-1.5 uppercase tracking-wider text-[10px]"><Wand2 className="w-3 h-3" /> Meeting topic</div>
          <pre className="whitespace-pre-wrap font-sans text-[11px] text-[#1C1C1A] leading-relaxed">{agentReply}</pre>
        </div>
      )}

      <AnimatePresence>
        {feedback && (
          <motion.div key={feedback.text} initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }}
            className={cn('px-3 py-2 rounded text-[11px] flex items-start gap-2 border', feedback.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-red-500/10 text-red-300 border-red-500/30')}>
            {feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}
            <span>{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
