'use client';

/**
 * DefenseActionPanel — security ops bench.
 * Structured threatAssessment / readinessScore / incidentResponse plus
 * private DTU, direct-message, and optional agent handoffs.
 */

import { readAgentReply } from '@/lib/agent-reply';
import { useState, type ChangeEvent } from 'react';
import { Shield, Activity, AlertOctagon, Sparkles, Send, Wand2, Loader2, Check, AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, apiHelpers } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePipe, useRecallableAction, RecallSlot } from '@/components/panel-polish';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('defense', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) return data.result as MacroEnvelope<T>;
  return data as MacroEnvelope<T>;
}

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'threat' | 'ready' | 'inc' | 'mint' | 'dm' | 'agent';
function pickMessage(e: unknown): string { const ax = e as { response?: { data?: { error?: string } }; message?: string }; return ax?.response?.data?.error ?? ax?.message ?? 'request failed'; }

interface Threat { threat: string; category: string; likelihood: number; impact: number; riskScore: number; severity: string; mitigation: string }
interface ThreatResult { threats: Threat[]; critical: number; total: number; overallThreatLevel: string; topThreat?: string }
interface ReadyResult { personnelReadiness: number; equipmentReadiness: number; trainingCompletion: number; supplyLevel: number; overallReadiness: number; weights?: { personnel: number; equipment: number; training: number; supplies: number }; status: string; gaps: string[] }
interface IncResult { incidentType?: string; severity?: string; responseTime?: string; escalationLevel?: string; immediateActions?: string[] }
// No seeded data — every input starts empty.
export function DefenseActionPanel() {
  const [threatName, setThreatName] = useState('');
  const [threatCategory, setThreatCategory] = useState('');
  const [threatLikelihood, setThreatLikelihood] = useState('');
  const [threatImpact, setThreatImpact] = useState('');
  const [threatMitigation, setThreatMitigation] = useState('');
  const [personnelReady, setPersonnelReady] = useState('');
  const [personnelTotal, setPersonnelTotal] = useState('');
  const [equipReady, setEquipReady] = useState('');
  const [equipTotal, setEquipTotal] = useState('');
  const [training, setTraining] = useState('');
  const [supplies, setSupplies] = useState('');
  const [incidentType, setIncidentType] = useState('');
  const [incidentSev, setIncidentSev] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [incidentLocation, setIncidentLocation] = useState('');
  const [incidentReporter, setIncidentReporter] = useState('');
  const [recipient, setRecipient] = useState('');

  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [threatResult, setThreatResult] = useState<ThreatResult | null>(null);
  const [readyResult, setReadyResult] = useState<ReadyResult | null>(null);
  const [incResult, setIncResult] = useState<IncResult | null>(null);
  const [mintedDtuId, setMintedDtuId] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string | null>(null);

  const ok = (m: string) => setFeedback({ kind: 'ok', text: m });
  const err = (m: string) => setFeedback({ kind: 'err', text: m });

  const pipe = usePipe();
  const dmRecall = useRecallableAction({ label: 'DM', windowMs: 60_000, onUndo: async (id) => { await api.delete(`/api/social/dm/${encodeURIComponent(id)}`); } });

  async function actThreat() {
    const likelihood = Number(threatLikelihood);
    const impact = Number(threatImpact);
    if (!threatName.trim() || !Number.isFinite(likelihood) || !Number.isFinite(impact)) {
      err('Threat name, likelihood, and impact are required.');
      return;
    }
    // FIX-defense-010: the server refuses threat names over 100 chars
    // (threat-add); refuse here with a visible error before assessing,
    // instead of accepting a name that can never be saved. No maxLength:
    // a cap on the field would silently truncate a paste, and this panel
    // has no save — the refusal is the honest shape. (The ThreatBoard
    // name field carries the same cap as maxLength + a live counter
    // because its form saves; this panel assesses, so it refuses.)
    if (threatName.trim().length > 100) {
      err('Threat name is too long (max 100 characters).');
      return;
    }
    try {
      setBusy('threat');
      setFeedback(null);
      const r = await callMacro<ThreatResult>('threatAssessment', {
        artifact: {
          data: {
            threats: [{
              name: threatName.trim(),
              category: threatCategory.trim() || 'general',
              likelihood: Math.max(0, Math.min(100, likelihood)) / 100,
              impact: Math.max(0, Math.min(100, impact)) / 100,
              mitigation: threatMitigation.trim() || undefined,
            }],
          },
        },
      });
      if (r.ok && r.result) { setThreatResult(r.result); pipe.publish('defense.threat', r.result, { label: `Threats ${r.result.critical} crit` }); ok(`${r.result.critical} critical · top: ${r.result.topThreat}.`); } else err(r.error ?? 'threat failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  // FIX-defense-005: the result card must always describe the inputs on
  // screen — editing any readiness input, or a recalculation that fails,
  // clears the previous result instead of leaving it standing beside the
  // new inputs or the error.
  const editReadyInput = (set: (v: string) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    if (readyResult) setReadyResult(null);
  };
  async function actReady() {
    const pr = parseInt(personnelReady, 10), pt = parseInt(personnelTotal, 10), er = parseInt(equipReady, 10), et = parseInt(equipTotal, 10), tr = parseInt(training, 10), su = parseInt(supplies, 10);
    if (![pr, pt, er, et, tr, su].every(Number.isFinite)) { setReadyResult(null); err('All 6 readiness metrics required.'); return; }
    setBusy('ready'); setFeedback(null);
    try {
      const r = await callMacro<ReadyResult>('readinessScore', { artifact: { data: { personnelReady: pr, personnelTotal: pt, equipmentOperational: er, equipmentTotal: et, trainingCompletionPercent: tr, suppliesPercent: su } } });
      if (r.ok && r.result) { setReadyResult(r.result); pipe.publish('defense.ready', r.result, { label: `Ready ${r.result.overallReadiness}%` }); ok(`${r.result.overallReadiness}% · ${r.result.status}.`); } else { setReadyResult(null); err(r.error ?? 'ready failed'); }
    } catch (e) { setReadyResult(null); err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actInc() {
    if (!incidentType.trim()) { err('Incident type required.'); return; }
    setBusy('inc'); setFeedback(null);
    try {
      const r = await callMacro<IncResult>('incidentResponse', {
        artifact: {
          data: {
            type: incidentType.trim(),
            severity: incidentSev,
            location: incidentLocation.trim() || undefined,
            reporter: incidentReporter.trim() || undefined,
          },
        },
      });
      if (r.ok && r.result) { setIncResult(r.result); pipe.publish('defense.inc', r.result, { label: `Inc ${r.result.escalationLevel}` }); ok(`Protocol: ${r.result.escalationLevel}.`); } else err(r.error ?? 'incident failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMint() {
    setBusy('mint'); setFeedback(null);
    try {
      const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Defense brief — ${readyResult?.status ?? threatResult?.overallThreatLevel ?? 'working analysis'}`, tags: ['defense', 'brief', readyResult?.status].filter((t): t is string => !!t), source: 'defense:ops:mint', meta: { visibility: 'private', consent: { allowCitations: false }, def: { threats: threatResult, ready: readyResult, inc: incResult } } }, 'knowledge', ['private']) });
      const id = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
      if (id) { setMintedDtuId(id); pipe.publish('defense.mintedDtuId', id, { label: `Sec DTU ${id.slice(0, 8)}…` }); ok(`Sec DTU ${id.slice(0, 8)}…`); } else err('No DTU id.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actDm() {
    if (!recipient.trim()) { err('Recipient required.'); return; }
    setBusy('dm'); setFeedback(null);
    const body = [`Defense brief`, '',
      threatResult ? `Threats: ${threatResult.critical} critical / ${threatResult.total} total · top: ${threatResult.topThreat} (${threatResult.overallThreatLevel})` : '',
      readyResult ? `Readiness: ${readyResult.overallReadiness}% · ${readyResult.status}${readyResult.gaps.length > 0 ? ` · gaps: ${readyResult.gaps.join(', ')}` : ''}` : '',
      incResult ? `Incident: ${incResult.incidentType} (${incResult.severity}) · response ${incResult.responseTime} · ${incResult.escalationLevel}` : '',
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
  async function actAgent() {
    setBusy('agent'); setFeedback(null); setAgentReply(null);
    try {
      const task = `Defense planning review. ${threatResult ? `Top threat: ${threatResult.topThreat} (${threatResult.overallThreatLevel}).` : ''} ${readyResult ? `Readiness ${readyResult.overallReadiness}% (${readyResult.status})${readyResult.gaps.length > 0 ? `, gaps: ${readyResult.gaps.join(', ')}` : ''}.` : ''} ${incResult ? `Active incident: ${incResult.incidentType} (${incResult.severity}).` : ''} Identify the single most urgent action and one 30-day planning priority. Plain text, 3 sentences max.`;
      const r = await api.post('/api/lens/run', { domain: 'chat_agent', name: 'do', input: { task, maxTurns: 3 } });
      const reply = readAgentReply(r.data);
      if (reply.ok) { setAgentReply(reply.text); ok('Brief ready.'); } else err(reply.reason);
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }

  const SEV_COLOR: Record<string, string> = { low: 'text-emerald-300', medium: 'text-amber-300', high: 'text-orange-300', critical: 'text-red-300' };
  const STATUS_COLOR: Record<string, string> = { 'combat-ready': 'text-emerald-300', 'operationally-ready': 'text-blue-300', 'limited-readiness': 'text-amber-300', 'not-ready': 'text-red-300' };

  return (
    <div className="rounded-lg border border-slate-500/20 bg-zinc-950/60 p-3 space-y-3">
      <header className="flex items-center gap-2 border-b border-slate-500/10 pb-2">
        <Shield className="h-4 w-4 text-slate-300" />
        <div>
          <h3 className="text-sm font-semibold text-white">Planning analysis</h3>
          <p className="text-[10px] text-zinc-500">Authored inputs only. Results are deterministic domain calculations, not live intelligence.</p>
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div className="space-y-1.5 rounded-lg border border-red-500/20 bg-red-500/[0.03] p-3">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-red-400"><AlertOctagon className="h-3 w-3" />Threat assessment</div>
          <input value={threatName} onChange={(e) => setThreatName(e.target.value)} placeholder="Threat name" className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-white" />
          <input value={threatCategory} onChange={(e) => setThreatCategory(e.target.value)} placeholder="Category" className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-white" />
          <div className="grid grid-cols-2 gap-1">
            <input inputMode="numeric" value={threatLikelihood} onChange={(e) => setThreatLikelihood(e.target.value)} placeholder="Likelihood %" className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-white" />
            <input inputMode="numeric" value={threatImpact} onChange={(e) => setThreatImpact(e.target.value)} placeholder="Impact %" className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-white" />
          </div>
          <input value={threatMitigation} onChange={(e) => setThreatMitigation(e.target.value)} placeholder="Mitigation" className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-white" />
          <button type="button" disabled={!!busy} onClick={actThreat} className="inline-flex items-center gap-1.5 rounded bg-red-500/15 px-2.5 py-1.5 text-[11px] font-medium text-red-200 disabled:opacity-40">
            {busy === 'threat' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertOctagon className="h-3.5 w-3.5" />}Assess threat
          </button>
        </div>
        <div className="space-y-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.03] p-3">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-green-400"><Activity className="h-3 w-3" />Readiness inputs</div>
          <div className="grid grid-cols-2 gap-1">
            <input type="text" value={personnelReady} onChange={editReadyInput(setPersonnelReady)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="P ready" />
            <input type="text" value={personnelTotal} onChange={editReadyInput(setPersonnelTotal)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="P total" />
            <input type="text" value={equipReady} onChange={editReadyInput(setEquipReady)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="E ready" />
            <input type="text" value={equipTotal} onChange={editReadyInput(setEquipTotal)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="E total" />
            <input type="text" value={training} onChange={editReadyInput(setTraining)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="Training %" />
            <input type="text" value={supplies} onChange={editReadyInput(setSupplies)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="Supply %" />
          </div>
          <button type="button" disabled={!!busy} onClick={actReady} className="inline-flex items-center gap-1.5 rounded bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 disabled:opacity-40">
            {busy === 'ready' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}Calculate readiness
          </button>
        </div>
        <div className="space-y-1.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.03] p-3">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-400"><AlertTriangle className="h-3 w-3" />Incident protocol</div>
          <input type="text" value={incidentType} onChange={(e) => setIncidentType(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1 text-[11px] text-white" placeholder="Incident type" />
          <select value={incidentSev} onChange={(e) => setIncidentSev(e.target.value as typeof incidentSev)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1 text-[11px] text-white">
            <option value="low">low</option><option value="medium">medium</option><option value="high">high</option><option value="critical">critical</option>
          </select>
          <input type="text" value={incidentLocation} onChange={(e) => setIncidentLocation(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1 text-[11px] text-white" placeholder="Location (optional)" />
          <input type="text" value={incidentReporter} onChange={(e) => setIncidentReporter(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1 text-[11px] text-white" placeholder="Reporter (optional)" />
          <button type="button" disabled={!!busy} onClick={actInc} className="inline-flex items-center gap-1.5 rounded bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 disabled:opacity-40">
            {busy === 'inc' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertTriangle className="h-3.5 w-3.5" />}Build response protocol
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] p-3">
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Brief handoff</span>
        <button type="button" disabled={!!busy} onClick={actMint} className="inline-flex items-center gap-1.5 rounded border border-violet-500/30 px-2.5 py-1.5 text-[11px] text-violet-200 disabled:opacity-40">
          {busy === 'mint' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}{mintedDtuId ? 'Private DTU saved' : 'Save private DTU'}
        </button>
        <input type="text" value={recipient} onChange={(e) => setRecipient(e.target.value)} className="min-w-44 rounded border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[11px] text-white" placeholder="DM recipient" />
        <button type="button" disabled={!!busy} onClick={actDm} className="inline-flex items-center gap-1.5 rounded border border-pink-500/30 px-2.5 py-1.5 text-[11px] text-pink-200 disabled:opacity-40">
          {busy === 'dm' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Send brief
        </button>
        <button type="button" disabled={!!busy} onClick={actAgent} className="inline-flex items-center gap-1.5 rounded border border-yellow-500/30 px-2.5 py-1.5 text-[11px] text-yellow-200 disabled:opacity-40">
          {busy === 'agent' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}Ask planning agent
        </button>
        <RecallSlot ctl={dmRecall} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {threatResult && (
          <div className="rounded-md border border-red-500/30 bg-red-500/5 p-2.5 max-h-60 overflow-y-auto">
            <div className="text-[10px] uppercase tracking-wider text-red-300 font-semibold">Threats · {threatResult.critical} critical · {threatResult.overallThreatLevel.toUpperCase()}</div>
            {threatResult.threats.slice(0, 6).map((t, i) => <div key={i} className={cn('text-[11px] mt-1', SEV_COLOR[t.severity])}><div className="flex items-center gap-2"><strong>{t.threat}</strong> <span className="font-mono text-[10px]">{t.riskScore}</span></div><div className="text-[10px] text-zinc-400">L {t.likelihood}% × I {t.impact}% · {t.category}</div><div className="text-[10px] text-zinc-400 italic">→ {t.mitigation}</div></div>)}
          </div>
        )}
        {readyResult && (
          <div className="rounded-md border border-green-500/30 bg-green-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-green-300 font-semibold">Readiness · {readyResult.status}</div>
            <div className={cn('text-3xl font-bold', STATUS_COLOR[readyResult.status])}>{readyResult.overallReadiness}%</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-1 text-[10px]">
              <div className="text-zinc-400">Personnel <span className="text-green-200 font-mono">{readyResult.personnelReadiness}%</span></div>
              <div className="text-zinc-400">Equipment <span className="text-green-200 font-mono">{readyResult.equipmentReadiness}%</span></div>
              <div className="text-zinc-400">Training <span className="text-green-200 font-mono">{readyResult.trainingCompletion}%</span></div>
              <div className="text-zinc-400">Supply <span className="text-green-200 font-mono">{readyResult.supplyLevel}%</span></div>
            </div>
            {readyResult.weights && (
              <div className="text-[10px] text-zinc-500 mt-1">
                Overall = Personnel ×{Math.round(readyResult.weights.personnel * 100)}% + Equipment ×{Math.round(readyResult.weights.equipment * 100)}% + Training ×{Math.round(readyResult.weights.training * 100)}% + Supply ×{Math.round(readyResult.weights.supplies * 100)}%
              </div>
            )}
            {readyResult.gaps.length > 0 && <div className="text-[10px] text-red-300 mt-1">⚠ gaps: {readyResult.gaps.join(', ')}</div>}
          </div>
        )}
        {incResult && (
          <div className={cn('rounded-md border p-2.5', SEV_COLOR[incResult.severity ?? 'medium'] === 'text-red-300' ? 'border-red-500/30 bg-red-500/5' : 'border-amber-500/30 bg-amber-500/5')}>
            <div className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">Incident · {incResult.severity}</div>
            <div className="text-[12px] font-semibold text-zinc-200">{incResult.incidentType}</div>
            <div className="text-[10px] text-zinc-400">response {incResult.responseTime} · escalate to {incResult.escalationLevel}</div>
            {(incResult.immediateActions ?? []).slice(0, 5).map((a, i) => <div key={i} className="text-[10px] text-amber-200 mt-0.5">→ {a}</div>)}
          </div>
        )}
      </div>

      {agentReply && (<div className="rounded-md border border-yellow-500/30 bg-yellow-500/5 p-3 max-h-60 overflow-y-auto"><div className="flex items-center gap-1.5 text-yellow-400 font-semibold mb-1.5 uppercase tracking-wider text-[10px]"><Wand2 className="w-3 h-3" /> Command action</div><pre className="whitespace-pre-wrap font-sans text-[11px] text-zinc-200 leading-relaxed">{agentReply}</pre></div>)}

      <AnimatePresence>
        {feedback && (<motion.div key={feedback.text} initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }} className={cn('px-3 py-2 rounded text-[11px] flex items-start gap-2 border', feedback.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-red-500/10 text-red-300 border-red-500/30')}>{feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}<span>{feedback.text}</span></motion.div>)}
      </AnimatePresence>
    </div>
  );
}
