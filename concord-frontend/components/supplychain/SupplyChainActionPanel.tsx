'use client';

/**
 * SupplyChainActionPanel — Scorecards & Ops bench.
 *
 * Wires the 4 "quick analysis" supplychain macros (leadTimeAnalysis /
 * inventoryOptimize / supplierScore / demandForecast) plus DTU mint / DM /
 * publish / agent-review bonus actions.
 *
 * Inputs are structured line-based fields (same `field | field | field`
 * idiom the rest of the domain uses in SupplyChainPlanner) instead of a raw
 * JSON-paste textarea — pasting JSON is not a designed input surface.
 *
 * Every rendered value comes from a real macro call. No mock data.
 */

import { useState } from 'react';
import { Truck, Package, Star, TrendingUp, Sparkles, Send, Globe, Wand2, Loader2, Check, AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, apiHelpers } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePipe, useRecallableAction, RecallSlot } from '@/components/panel-polish';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('supplychain', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) return data.result as MacroEnvelope<T>;
  return data as MacroEnvelope<T>;
}

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'lead' | 'inv' | 'sup' | 'fore' | 'mint' | 'dm' | 'publish' | 'agent';
function pickMessage(e: unknown): string { const ax = e as { response?: { data?: { error?: string } }; message?: string }; return ax?.response?.data?.error ?? ax?.message ?? 'request failed'; }

interface LeadResult { ordersAnalyzed: number; avgLeadTimeDays: number; minDays: number; maxDays: number; reliability: string }
interface InvItem { item: string; currentStock: number; reorderPoint: number; safetyStock: number; eoq: number; daysOfStock: number; needsReorder: boolean }
interface InvResult { items: InvItem[]; needsReorder: number; totalItems: number }
interface ScoredSup { supplier: string; quality: number | null; delivery: number | null; price: number | null; responsiveness: number | null; totalScore: number | null; tier: string | null; scoredOn?: string[]; missingInputs?: string[] }
interface SupResult { suppliers: ScoredSup[]; topSupplier: string | null; atRisk: number; method?: string; message?: string }
interface ForecastPt { period: string; predicted: number; confidence: string }
interface ForecastResult { historicalPeriods: number; avgDemand: number; trend: string; forecast: ForecastPt[]; method?: string; alpha?: number; mapePct?: number; accuracy?: string }

const AREA = 'w-full bg-zinc-900 border border-zinc-800 rounded px-2.5 py-1.5 text-[11px] text-white font-mono placeholder:text-zinc-400';
const FIELD_LABEL = 'text-[10px] uppercase tracking-wider font-semibold';

/* Example lines for a bulk editor, shown OUTSIDE the input so example
   content can never be mistaken for the user's own data. Loading one is a
   deliberate action that fills the editor with real, editable lines. */
function ExampleBlock({ lines, onLoad }: { lines: string; onLoad: () => void }) {
  return (
    <div className="rounded border border-dashed border-zinc-800 bg-zinc-900/20 px-2 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] uppercase tracking-wider text-zinc-400 font-semibold">Example — not your data</span>
        <button type="button" onClick={onLoad} className="text-[10px] font-semibold text-teal-300 hover:text-teal-200">Load example</button>
      </div>
      <pre className="mt-1 whitespace-pre-wrap font-mono text-[10px] text-zinc-400">{lines}</pre>
    </div>
  );
}

// order line: reference | supplier | orderDate | receivedDate (blank = still pending)
function parseOrders(text: string) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [id, supplier, orderDate, receivedDate] = l.split('|').map((x) => x.trim());
    return { id, supplier, orderDate, receivedDate: receivedDate || undefined };
  });
}
// item line: name | dailyDemand | leadTimeDays | currentStock | orderCost | holdingCost
function scoreField(raw: string | undefined, label: string): { value?: number; error?: string } {
  if (!raw) return {};
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return { error: `${label} must be a number from 0 to 100.` };
  return { value: n };
}
function countField(raw: string | undefined, label: string, min: number): { value?: number; error?: string } {
  if (!raw) return { error: `${label} is required.` };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return { error: `${label} must be a number of at least ${min}.` };
  return { value: n };
}
function parseInvItems(text: string): { items: Array<Record<string, unknown>>; error?: string } {
  const items: Array<Record<string, unknown>> = [];
  for (const l of text.split('\n').map((line) => line.trim()).filter(Boolean)) {
    const [name, dd, lt, cur, oc, hc] = l.split('|').map((x) => x.trim());
    const who = name || 'Item';
    const fields = [
      countField(dd, `${who} daily demand`, 0),
      countField(lt, `${who} lead time`, 0),
      countField(cur, `${who} current stock`, 0),
      countField(oc, `${who} order cost`, 0),
      countField(hc, `${who} holding cost`, 0),
    ];
    const bad = fields.find((f) => f.error);
    if (bad?.error) return { items: [], error: bad.error };
    items.push({
      name,
      dailyDemand: fields[0].value,
      leadTimeDays: fields[1].value,
      currentStock: fields[2].value,
      orderCost: fields[3].value,
      holdingCost: fields[4].value,
    });
  }
  return { items };
}
// supplier line: name | qualityScore | onTimePercent | priceCompetitiveness | responsiveness
function parseSuppliers(text: string): { suppliers: Array<Record<string, unknown>>; error?: string } {
  const suppliers: Array<Record<string, unknown>> = [];
  for (const l of text.split('\n').map((line) => line.trim()).filter(Boolean)) {
    const parts = l.split('|').map((x) => x.trim());
    const [name, q, ot, price, resp] = parts;
    const who = name || 'Supplier';
    // FIX-supplychain-003: a line with no pipe separator is not a supplier
    // line at all — the documented shape is name | quality | on-time | ...
    // Without this, junk like '{bad' sailed through as a supplier name with
    // no metrics and rendered as a 'not scored' row under TOP: NONE SCORED.
    if (parts.length < 2) return { suppliers: [], error: `${who} must be a supplier line: name | quality | on-time.` };
    const fields = [
      scoreField(q, `${who} quality`),
      scoreField(ot, `${who} on-time`),
      scoreField(price, `${who} price`),
      scoreField(resp, `${who} responsiveness`),
    ];
    const bad = fields.find((f) => f.error);
    if (bad?.error) return { suppliers: [], error: bad.error };
    const row: Record<string, unknown> = { name };
    if (fields[0].value !== undefined) row.qualityScore = fields[0].value;
    if (fields[1].value !== undefined) row.onTimePercent = fields[1].value;
    if (fields[2].value !== undefined) row.priceCompetitiveness = fields[2].value;
    if (fields[3].value !== undefined) row.responsiveness = fields[3].value;
    suppliers.push(row);
  }
  return { suppliers };
}
// demand history: space/comma separated values, oldest first
function parseHistory(text: string) {
  return text.split(/[\s,]+/).map((t) => Number(t)).filter((n) => Number.isFinite(n)).map((demand) => ({ demand }));
}

// No seeded data — every input starts empty.
export function SupplyChainActionPanel() {
  const [ordersText, setOrdersText] = useState('');
  const [invText, setInvText] = useState('');
  const [supText, setSupText] = useState('');
  const [histText, setHistText] = useState('');
  const [alphaText, setAlphaText] = useState('0.3');
  const [recipient, setRecipient] = useState('');

  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [leadResult, setLeadResult] = useState<LeadResult | null>(null);
  const [invResult, setInvResult] = useState<InvResult | null>(null);
  const [supResult, setSupResult] = useState<SupResult | null>(null);
  const [foreResult, setForeResult] = useState<ForecastResult | null>(null);
  const [mintedDtuId, setMintedDtuId] = useState<string | null>(null);
  const [publishedDtuId, setPublishedDtuId] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string | null>(null);

  const ok = (m: string) => setFeedback({ kind: 'ok', text: m });
  const err = (m: string) => setFeedback({ kind: 'err', text: m });

  const pipe = usePipe();
  const dmRecall = useRecallableAction({ label: 'DM', windowMs: 60_000, onUndo: async (id) => { await api.delete(`/api/social/dm/${encodeURIComponent(id)}`); } });
  const publishRecall = useRecallableAction({ label: 'publish', windowMs: 30_000, onUndo: async (id) => { await api.delete(`/api/dtus/${encodeURIComponent(id)}/publish`); setPublishedDtuId(null); } });

  async function actLead() {
    const orders = parseOrders(ordersText);
    if (orders.length === 0) { err('Add at least one order line.'); return; }
    setBusy('lead'); setFeedback(null);
    try {
      const r = await callMacro<LeadResult>('leadTimeAnalysis', { artifact: { data: { orders } } });
      if (r.ok && r.result) { setLeadResult(r.result); pipe.publish('supplychain.lead', r.result, { label: `Lead ${r.result.avgLeadTimeDays}d` }); ok(`Avg ${r.result.avgLeadTimeDays}d (${r.result.reliability}).`); } else err(r.error ?? 'lead failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actInv() {
    const parsed = parseInvItems(invText);
    if (parsed.error) { err(parsed.error); return; }
    const items = parsed.items;
    if (items.length === 0) { err('Add at least one inventory item line.'); return; }
    setBusy('inv'); setFeedback(null);
    try {
      const r = await callMacro<InvResult>('inventoryOptimize', { artifact: { data: { items } } });
      if (r.ok && r.result) { setInvResult(r.result); pipe.publish('supplychain.inv', r.result, { label: `Inv ${r.result.needsReorder}/${r.result.totalItems}` }); ok(`${r.result.needsReorder} of ${r.result.totalItems} need reorder.`); } else err(r.error ?? 'inv failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actSup() {
    const parsed = parseSuppliers(supText);
    if (parsed.error) { err(parsed.error); return; }
    const suppliers = parsed.suppliers;
    if (suppliers.length === 0) { err('Add at least one supplier line.'); return; }
    setBusy('sup'); setFeedback(null);
    try {
      const r = await callMacro<SupResult>('supplierScore', { artifact: { data: { suppliers } } });
      if (r.ok && r.result?.message && !r.result.suppliers) { setSupResult(null); err(r.result.message); }
      else if (r.ok && r.result && r.result.topSupplier == null && (r.result.suppliers || []).every((s) => s.totalScore == null)) { setSupResult(r.result); err('No supplier could be scored. Add a quality or on-time number from 0 to 100.'); }
      else if (r.ok && r.result) { setSupResult(r.result); pipe.publish('supplychain.sup', r.result, { label: `Top: ${r.result.topSupplier ?? 'none scored'}` }); ok(`Top: ${r.result.topSupplier ?? 'none scored'} · at-risk ${r.result.atRisk}.`); } else err(r.error ?? 'sup failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actFore() {
    const history = parseHistory(histText);
    if (history.length < 3) { err('Enter at least 3 demand values.'); return; }
    const alpha = Number(alphaText);
    if (!Number.isFinite(alpha) || alpha < 0.05 || alpha > 0.95) { err('Alpha must be a number from 0.05 to 0.95.'); return; }
    setBusy('fore'); setFeedback(null);
    try {
      const r = await callMacro<ForecastResult & { message?: string }>('demandForecast', { artifact: { data: { history, alpha } } });
      if (r.ok && r.result?.message && !r.result.forecast) { setForeResult(null); err(r.result.message); }
      else if (r.ok && r.result) { setForeResult(r.result); pipe.publish('supplychain.fore', r.result, { label: `Forecast ${r.result.trend}` }); ok(`${r.result.trend} · avg ${r.result.avgDemand}.`); } else err(r.error ?? 'forecast failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMint() {
    setBusy('mint'); setFeedback(null);
    try {
      const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Ops — ${supResult?.topSupplier ?? 'pipeline'}`, tags: ['supplychain', 'ops', supResult?.topSupplier].filter((t): t is string => !!t), source: 'supplychain:ops:mint', meta: { visibility: 'private', consent: { allowCitations: false }, sc: { lead: leadResult, inv: invResult, sup: supResult, fore: foreResult } } }, 'dataset', ['private']) });
      const id = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
      if (id) { setMintedDtuId(id); pipe.publish('supplychain.mintedDtuId', id, { label: `Ops DTU ${id.slice(0, 8)}…` }); ok(`Ops DTU ${id.slice(0, 8)}…`); } else err('No DTU id.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actDm() {
    if (!recipient.trim()) { err('Recipient required.'); return; }
    setBusy('dm'); setFeedback(null);
    const body = [`🚚 Ops brief`, '',
      leadResult ? `Lead time: avg ${leadResult.avgLeadTimeDays}d (${leadResult.minDays}-${leadResult.maxDays}, ${leadResult.reliability})` : '',
      invResult ? `Inventory: ${invResult.needsReorder}/${invResult.totalItems} need reorder` : '',
      supResult ? `Top supplier: ${supResult.topSupplier ?? 'none scored'} · ${supResult.atRisk} at-risk` : '',
      foreResult ? `Forecast (${foreResult.trend}): +1=${foreResult.forecast[0]?.predicted} / +2=${foreResult.forecast[1]?.predicted} / +3=${foreResult.forecast[2]?.predicted}` : '',
      mintedDtuId ? `\n[DTU ${mintedDtuId}]` : '',
    ].filter(Boolean).join('\n');
    try {
      const messageId = await dmRecall.run(async () => {
        const r = await api.post('/api/social/dm', { toUserId: recipient.trim(), content: body });
        if (r.data?.ok === false) throw new Error(r.data?.error ?? 'send failed');
        return r.data?.message?.id as string;
      });
      if (messageId) { ok('Sent. 60s to recall.'); setRecipient(''); }
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actPublish() {
    if (!supResult) { err('Run supplier score first.'); return; }
    setBusy('publish'); setFeedback(null);
    try {
      const id = await publishRecall.run(async () => {
        const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Supplier scorecard (anon)`, tags: ['supplychain', 'benchmark', 'public'], source: 'supplychain:scorecard:publish', meta: { visibility: 'public', consent: { allowCitations: true }, anon: true, supScorecard: supResult } }, 'dataset', ['private', 'public_view', 'social_post']) });
        const newId = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
        if (!newId) throw new Error('No DTU id.');
        const pub = await api.post(`/api/dtus/${encodeURIComponent(newId)}/publish`);
        if (pub.data?.ok === false) throw new Error(pub.data?.error ?? 'publish failed');
        return newId as string;
      });
      if (id) { setPublishedDtuId(id); pipe.publish('supplychain.publishedDtuId', id, { label: `Public scorecard ${id.slice(0, 8)}…` }); ok(`Published ${id.slice(0, 8)}… · 30s to recall.`); }
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actAgent() {
    setBusy('agent'); setFeedback(null); setAgentReply(null);
    try {
      const task = `Supply-chain ops review. ${leadResult ? `Lead times avg ${leadResult.avgLeadTimeDays}d (${leadResult.reliability}).` : ''} ${invResult ? `${invResult.needsReorder} of ${invResult.totalItems} items need reorder.` : ''} ${supResult ? `Top supplier ${supResult.topSupplier}, ${supResult.atRisk} at-risk suppliers.` : ''} ${foreResult ? `Demand ${foreResult.trend}.` : ''} Identify the single biggest resilience risk + one concrete mitigation. Plain text, 3 sentences max.`;
      const r = await api.post('/api/lens/run', { domain: 'chat_agent', name: 'do', input: { task, maxTurns: 3 } });
      const reply = r.data?.result?.answer ?? r.data?.result?.reply ?? r.data?.result?.summary ?? r.data?.result?.output ?? r.data?.reply;
      if (reply) { setAgentReply(typeof reply === 'string' ? reply : JSON.stringify(reply, null, 2)); ok('Risk ready.'); } else err('The assistant sent back no reply. Try again.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }

  const bonusActions = [
    { id: 'mint' as ActionId, label: mintedDtuId ? 'Saved' : 'Mint DTU', desc: mintedDtuId ? `${mintedDtuId.slice(0, 8)}…` : 'Private ops record', icon: Sparkles, accent: '#c084fc', handler: actMint },
    { id: 'dm' as ActionId, label: 'DM brief', desc: 'Send ops brief', icon: Send, accent: '#f472b6', handler: actDm },
    { id: 'publish' as ActionId, label: publishedDtuId ? 'Published' : 'Publish', desc: publishedDtuId ? `${publishedDtuId.slice(0, 8)}…` : 'Anon benchmark', icon: Globe, accent: '#15803d', handler: actPublish },
    { id: 'agent' as ActionId, label: 'Risk review', desc: 'Agent: resilience', icon: Wand2, accent: '#eab308', handler: actAgent },
  ];

  const TIER_COLOR: Record<string, string> = { preferred: 'text-emerald-300', approved: 'text-blue-300', conditional: 'text-amber-300', 'at-risk': 'text-red-300' };
  const REL_COLOR: Record<string, string> = { excellent: 'text-emerald-300', good: 'text-blue-300', acceptable: 'text-amber-300', poor: 'text-red-300' };

  return (
    <div className="space-y-4">
      <header className="flex items-center gap-2">
        <Truck className="h-4 w-4 text-blue-400" />
        <h2 className="text-sm font-semibold text-white">Scorecards &amp; quick analysis</h2>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">lead time · EOQ · supplier scorecard · forecast</span>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-md border border-zinc-800 bg-zinc-900/30 p-2.5 space-y-1.5">
          <label className={cn(FIELD_LABEL, 'text-blue-400')}>Orders — <span className="normal-case text-zinc-400">reference | supplier | orderDate | receivedDate</span></label>
          <textarea value={ordersText} onChange={(e) => setOrdersText(e.target.value)} rows={4} className={AREA} />
          <ExampleBlock lines={'PO-101 | Acme Corp | 2026-05-01 | 2026-05-09\nPO-102 | Globex | 2026-06-02 | '} onLoad={() => setOrdersText('PO-101 | Acme Corp | 2026-05-01 | 2026-05-09\nPO-102 | Globex | 2026-06-02 | ')} />
          <button onClick={actLead} disabled={busy !== null} className="flex items-center gap-1.5 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
            {busy === 'lead' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Truck className="w-3.5 h-3.5" />} Analyze lead time
          </button>
        </div>
        <div className="rounded-md border border-zinc-800 bg-zinc-900/30 p-2.5 space-y-1.5">
          <label className={cn(FIELD_LABEL, 'text-green-400')}>Inventory — <span className="normal-case text-zinc-400">name | dailyDemand | leadTimeDays | currentStock | orderCost | holdingCost</span></label>
          <textarea value={invText} onChange={(e) => setInvText(e.target.value)} rows={4} className={AREA} />
          <ExampleBlock lines={'Widget A | 12 | 7 | 40 | 50 | 5\nWidget B | 6 | 5 | 90 | 60 | 4'} onLoad={() => setInvText('Widget A | 12 | 7 | 40 | 50 | 5\nWidget B | 6 | 5 | 90 | 60 | 4')} />
          <button onClick={actInv} disabled={busy !== null} className="flex items-center gap-1.5 rounded bg-green-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-green-500 disabled:opacity-50">
            {busy === 'inv' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Package className="w-3.5 h-3.5" />} Optimize (EOQ)
          </button>
        </div>
        <div className="rounded-md border border-zinc-800 bg-zinc-900/30 p-2.5 space-y-1.5">
          <label className={cn(FIELD_LABEL, 'text-amber-400')}>Suppliers — <span className="normal-case text-zinc-400">name | qualityScore | onTimePercent | priceCompetitiveness | responsiveness</span></label>
          <textarea value={supText} onChange={(e) => setSupText(e.target.value)} rows={4} className={AREA} />
          <ExampleBlock lines={'Acme Corp | 45 | 55\nGlobex | 80 | 92 | 70 | 85'} onLoad={() => setSupText('Acme Corp | 45 | 55\nGlobex | 80 | 92 | 70 | 85')} />
          <button onClick={actSup} disabled={busy !== null} className="flex items-center gap-1.5 rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 disabled:opacity-50">
            {busy === 'sup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Star className="w-3.5 h-3.5" />} Score suppliers
          </button>
        </div>
        <div className="rounded-md border border-zinc-800 bg-zinc-900/30 p-2.5 space-y-1.5">
          <label className={cn(FIELD_LABEL, 'text-cyan-400')}>Demand history — <span className="normal-case text-zinc-400">space/comma-separated, oldest first</span></label>
          <textarea value={histText} onChange={(e) => setHistText(e.target.value)} rows={4} className={AREA} />
          <ExampleBlock lines="120 95 140 180 130 100 155 200" onLoad={() => setHistText('120 95 140 180 130 100 155 200')} />
          <div className="flex items-center gap-2">
            <label className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold" htmlFor="sc-alpha">Smoothing α</label>
            <input id="sc-alpha" type="number" min="0.05" max="0.95" step="0.05" value={alphaText} onChange={(e) => setAlphaText(e.target.value)}
              className="w-20 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white" />
            <span className="text-[10px] text-zinc-400">higher α follows recent demand faster</span>
          </div>
          <button onClick={actFore} disabled={busy !== null} className="flex items-center gap-1.5 rounded bg-cyan-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50">
            {busy === 'fore' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5" />} Forecast demand
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
        {leadResult && (
          <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-blue-300 font-semibold">Lead time · {leadResult.ordersAnalyzed} orders</div>
            <div className="text-2xl font-bold text-blue-300">{leadResult.avgLeadTimeDays}<span className="text-xs text-zinc-400">d avg</span></div>
            <div className="text-[10px] text-zinc-400">range {leadResult.minDays}-{leadResult.maxDays}d</div>
            <div className={cn('text-[10px] font-semibold', REL_COLOR[leadResult.reliability])}>{leadResult.reliability}</div>
          </div>
        )}
        {invResult && (
          <div className="rounded-md border border-green-500/30 bg-green-500/5 p-2.5 max-h-44 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-green-300 font-semibold">Inventory · {invResult.needsReorder}/{invResult.totalItems} reorder</div>
            {invResult.items.slice(0, 4).map((i, idx) => <div key={idx} className={cn('text-[10px] mt-0.5', i.needsReorder ? 'text-red-300' : 'text-zinc-300')}><span className="font-mono">{i.item}</span> · stock {i.currentStock} · ROP {i.reorderPoint} · EOQ {i.eoq} · {i.daysOfStock}d{i.needsReorder ? ' ⚠' : ''}</div>)}
          </div>
        )}
        {supResult && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5 max-h-44 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">Scorecard · top: {supResult.topSupplier ?? 'none scored'}</div>
            {supResult.suppliers.slice(0, 5).map((s, i) => s.totalScore === null
              ? <div key={i} className="text-[10px] text-zinc-400 mt-0.5"><span className="font-mono">{s.supplier}</span> · not scored — no metrics supplied</div>
              : <div key={i} className="text-[10px] text-zinc-300 mt-0.5 flex items-center gap-2"><span className={cn('font-mono w-16 truncate', s.tier ? TIER_COLOR[s.tier] : '')}>{s.supplier}</span><div className="flex-1 h-1 bg-zinc-800 rounded-full overflow-hidden"><div className="h-full bg-amber-400" style={{ width: `${s.totalScore}%` }} /></div><span className="font-mono text-amber-200">{s.totalScore}</span>{(s.missingInputs?.length ?? 0) > 0 && <span className="text-zinc-400">on {s.scoredOn?.length ?? 0}/4 metrics</span>}</div>)}
            {supResult.method && <div className="text-[9px] text-zinc-400 mt-1.5">{supResult.method}</div>}
          </div>
        )}
        {foreResult && (
          <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">Forecast · {foreResult.trend}</div>
            <div className="text-2xl font-bold text-cyan-300">{foreResult.avgDemand}<span className="text-xs text-zinc-400"> avg</span></div>
            {foreResult.forecast.map((f, i) => <div key={i} className="text-[11px] text-zinc-300">{f.period}: <span className="text-cyan-200 font-mono">{f.predicted}</span> <span className="text-zinc-400">({f.confidence})</span></div>)}
            {foreResult.method && <div className="text-[9px] text-zinc-400 mt-1.5">Exponential smoothing (α {foreResult.alpha}){foreResult.mapePct !== undefined ? ` · in-sample MAPE ${foreResult.mapePct}% (${foreResult.accuracy})` : ''} — the forecast holds the smoothed level, it does not extrapolate a trend.</div>}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 space-y-2.5">
        <div className={cn(FIELD_LABEL, 'text-zinc-400')}>Share this analysis</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {bonusActions.map(act => {
            const Icon = act.icon; const isBusy = busy === act.id;
            return (
              <button key={act.id} type="button" disabled={busy !== null} onClick={act.handler}
                className={cn('flex flex-col items-start gap-1.5 p-2.5 rounded-lg text-left border transition-all', 'bg-zinc-900/40 border-zinc-800 hover:bg-zinc-800/60 hover:border-zinc-700', 'disabled:opacity-40 disabled:cursor-not-allowed')}>
                <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ backgroundColor: act.accent + '20', color: act.accent }}>
                  {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
                </div>
                <div className="text-[11px] font-semibold text-zinc-100 leading-tight">{act.label}</div>
                <div className="text-[10px] text-zinc-400 leading-tight line-clamp-2">{act.desc}</div>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input type="text" value={recipient} onChange={(e) => setRecipient(e.target.value)} className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white" placeholder="DM recipient (userId)" />
          <RecallSlot ctl={dmRecall} />
          <RecallSlot ctl={publishRecall} />
        </div>
      </div>

      {agentReply && (<div className="rounded-md border border-yellow-500/30 bg-yellow-500/5 p-3 max-h-60 overflow-y-auto"><div className="flex items-center gap-1.5 text-yellow-400 font-semibold mb-1.5 uppercase tracking-wider text-[10px]"><Wand2 className="w-3 h-3" /> Resilience play</div><pre className="whitespace-pre-wrap font-sans text-[11px] text-zinc-200 leading-relaxed">{agentReply}</pre></div>)}

      <AnimatePresence>
        {feedback && (<motion.div key={feedback.text} initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }} className={cn('px-3 py-2 rounded text-[11px] flex items-start gap-2 border', feedback.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-red-500/10 text-red-300 border-red-500/30')}>{feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}<span>{feedback.text}</span></motion.div>)}
      </AnimatePresence>
    </div>
  );
}
