'use client';

/**
 * ChemActionPanel — chemist's lab bench.
 * molecular-weight / calc-molarity / calc-ph / calc-dilution +
 * mint/DM/publish/agent.
 */

import { readAgentReply } from '@/lib/agent-reply';
import { useState } from 'react';
import { FlaskConical, Beaker, Droplets, Scale, Sparkles, Send, Globe, Wand2, Loader2, Check, AlertTriangle, Microscope, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, apiHelpers } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePipe, useRecallableAction, RecallSlot } from '@/components/panel-polish';
import { SigningStatus, signingInfoFrom, type SigningInfo } from './SigningStatus';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string; signed?: boolean; reason?: string; saveError?: string; receiptId?: string; receiptUrl?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('chem', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) return data.result as MacroEnvelope<T>;
  return data as MacroEnvelope<T>;
}

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'eq' | 'mw' | 'molarity' | 'ph' | 'dilution' | 'analyze' | 'balance' | 'solution' | 'mint' | 'dm' | 'publish' | 'agent';
function pickMessage(e: unknown): string { const ax = e as { response?: { data?: { error?: string } }; message?: string }; return ax?.response?.data?.error ?? ax?.message ?? 'request failed'; }

interface EqResult { fuel: string; phi: number; T0: number; P0: number; status: string; reason?: string; adiabaticFlameTemperatureK?: number; majorProducts?: { species: string; moleFraction: number }[]; verdict?: string; reference?: { case: string; value: number; unit: string; tolerance: number } }
interface MWComponent { element: string; name?: string; count: number; atomicMass: number; contribution: number; percentMass: number }
interface MWResult { formula: string; molecularWeight: number; units: string; components: MWComponent[] }
interface MolarityResult { moles?: number; liters?: number; molarity?: number; formula?: string }
interface PhResult { pH: number; pOH: number; hPlus: number; ohMinus: number; classification: string }
interface DilutionResult { m1: number; v1: number; m2: number; v2: number; formula?: string }
interface AnalyzeResult { formula: string; molecularWeight: number; empiricalFormula: string; degreeOfUnsaturation: number | null; totalAtoms: number; elements: { element: string; count: number; massPercent: number }[] }
interface BalanceResult { balanced: boolean; equation: string; reactants: { formula: string; coefficient: number }[]; products: { formula: string; coefficient: number }[] }
interface SolutionResult { pH?: number; pOH?: number; nature?: string; type?: string; concentration?: number; message?: string }

export function ChemActionPanel() {
  const [formula, setFormula] = useState('');
  const [eqFuel, setEqFuel] = useState<'CH4' | 'H2'>('CH4');
  const [eqPhi, setEqPhi] = useState('1');
  const [eqT0, setEqT0] = useState('300');
  const [eqP0, setEqP0] = useState('1');
  const [eqResult, setEqResult] = useState<EqResult | null>(null);
  const [molMoles, setMolMoles] = useState('');
  const [molLiters, setMolLiters] = useState('');
  const [molMolarity, setMolMolarity] = useState('');
  const [phConcentration, setPhConcentration] = useState('');
  const [phKind, setPhKind] = useState<'acid' | 'base' | 'h_plus' | 'oh_minus'>('acid');
  const [dilM1, setDilM1] = useState('');
  const [dilV1, setDilV1] = useState('');
  const [dilM2, setDilM2] = useState('');
  const [dilV2, setDilV2] = useState('');
  const [recipient, setRecipient] = useState('');
  const [dmMessage, setDmMessage] = useState('');
  const [analyzeFormula, setAnalyzeFormula] = useState('');
  const [balanceEquation, setBalanceEquation] = useState('H2 + O2 -> H2O');
  const [solConcentration, setSolConcentration] = useState('');
  const [solType, setSolType] = useState<'strong-acid' | 'strong-base'>('strong-acid');

  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [mwResult, setMwResult] = useState<MWResult | null>(null);
  const [signing, setSigning] = useState<Record<string, SigningInfo>>({});
  const markSigning = (k: string, env: unknown) => setSigning((m) => ({ ...m, [k]: signingInfoFrom(env) }));
  const [molarityResult, setMolarityResult] = useState<MolarityResult | null>(null);
  const [phResult, setPhResult] = useState<PhResult | null>(null);
  const [dilutionResult, setDilutionResult] = useState<DilutionResult | null>(null);
  const [analyzeResult, setAnalyzeResult] = useState<AnalyzeResult | null>(null);
  const [balanceResult, setBalanceResult] = useState<BalanceResult | null>(null);
  const [solutionResult, setSolutionResult] = useState<SolutionResult | null>(null);
  const [mintedDtuId, setMintedDtuId] = useState<string | null>(null);
  const [publishedDtuId, setPublishedDtuId] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string | null>(null);

  const ok = (t: string) => setFeedback({ kind: 'ok', text: t });
  const err = (t: string) => setFeedback({ kind: 'err', text: t });

  const pipe = usePipe();
  const dmRecall = useRecallableAction({ label: 'DM', windowMs: 60_000, onUndo: async (id) => { await api.delete(`/api/social/dm/${encodeURIComponent(id)}`); } });
  const publishRecall = useRecallableAction({ label: 'publish', windowMs: 30_000, onUndo: async (id) => { await api.delete(`/api/dtus/${encodeURIComponent(id)}/publish`); setPublishedDtuId(null); } });

  async function actMW() {
    if (!formula.trim()) { err('Formula required (e.g. C6H12O6).'); return; }
    setBusy('mw'); setFeedback(null);
    try {
      const r = await callMacro<MWResult>('molecular-weight', { formula: formula.trim() });
      if (r.ok && r.result) { setMwResult(r.result); markSigning('mw', r); pipe.publish('chem.mw', r.result, { label: `MW ${r.result.molecularWeight}` }); ok(`MW = ${r.result.molecularWeight} g/mol.`); } else err(r.error ?? 'mw failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actEquilibrium() {
    const phi = Number(eqPhi), T0 = Number(eqT0), P0 = Number(eqP0);
    if (![phi, T0, P0].every(Number.isFinite)) { err('phi, T0 and P0 must be numbers.'); return; }
    setBusy('eq'); setFeedback(null);
    try {
      const r = await callMacro<EqResult>('equilibrium', { fuel: eqFuel, phi, T0, P0 });
      if (r.ok && r.result) {
        setEqResult(r.result); markSigning('eq', r);
        const t = r.result.adiabaticFlameTemperatureK;
        if (typeof t === 'number') { pipe.publish('chem.equilibrium', r.result, { label: `T_ad ${t} K` }); ok(`T_ad = ${t} K.`); }
        else err(r.result.reason ?? 'the chemistry kernel did not compute a result');
      } else err(r.error ?? 'equilibrium failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMolarity() {
    const input: Record<string, number> = {};
    if (molMoles) input.moles = parseFloat(molMoles);
    if (molLiters) input.liters = parseFloat(molLiters);
    if (molMolarity) input.molarity = parseFloat(molMolarity);
    if (Object.keys(input).length < 2) { err('Provide at least 2 of: moles, liters, molarity.'); return; }
    setBusy('molarity'); setFeedback(null);
    try {
      const r = await callMacro<MolarityResult>('calc-molarity', input);
      if (r.ok && r.result) { setMolarityResult(r.result); markSigning('molarity', r); pipe.publish('chem.molarity', r.result, { label: `M ${r.result.molarity}` }); ok(`M = ${r.result.molarity} mol/L.`); } else err(r.error ?? 'molarity failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actPh() {
    const c = parseFloat(phConcentration);
    if (!Number.isFinite(c)) { err('Concentration required (mol/L).'); return; }
    setBusy('ph'); setFeedback(null);
    try {
      const r = await callMacro<PhResult>('calc-ph', { concentration: c, kind: phKind });
      if (r.ok && r.result) { setPhResult(r.result); markSigning('ph', r); pipe.publish('chem.ph', r.result, { label: `pH ${r.result.pH}` }); ok(`pH = ${r.result.pH} (${r.result.classification}).`); } else err(r.error ?? 'ph failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actDilution() {
    const input: Record<string, number> = {};
    if (dilM1) input.m1 = parseFloat(dilM1);
    if (dilV1) input.v1 = parseFloat(dilV1);
    if (dilM2) input.m2 = parseFloat(dilM2);
    if (dilV2) input.v2 = parseFloat(dilV2);
    if (Object.keys(input).length < 3) { err('Provide 3 of m1/v1/m2/v2 to solve for the 4th.'); return; }
    setBusy('dilution'); setFeedback(null);
    try {
      const r = await callMacro<DilutionResult>('calc-dilution', input);
      if (r.ok && r.result) { setDilutionResult(r.result); markSigning('dilution', r); pipe.publish('chem.dilution', r.result, { label: `M₁V₁=M₂V₂` }); ok(`Resolved.`); } else err(r.error ?? 'dilution failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actAnalyze() {
    if (!analyzeFormula.trim()) { err('Formula required (e.g. C6H12O6).'); return; }
    setBusy('analyze'); setFeedback(null);
    try {
      const r = await callMacro<AnalyzeResult>('molecularAnalysis', { formula: analyzeFormula.trim() });
      if (r.ok && r.result) { setAnalyzeResult(r.result); markSigning('analyze', r); pipe.publish('chem.analyze', r.result, { label: `${r.result.formula} · ${r.result.molecularWeight} g/mol` }); ok(`${r.result.totalAtoms} atoms, MW ${r.result.molecularWeight}.`); }
      else err(r.error ?? 'analysis failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actBalance() {
    if (!balanceEquation.includes('->') && !balanceEquation.includes('→') && !balanceEquation.includes('=')) { err('Equation needs an arrow, e.g. H2 + O2 -> H2O.'); return; }
    setBusy('balance'); setFeedback(null);
    try {
      const r = await callMacro<BalanceResult>('balanceReaction', { equation: balanceEquation.trim() });
      if (r.ok && r.result) { setBalanceResult(r.result); markSigning('balance', r); pipe.publish('chem.balance', r.result, { label: r.result.equation }); ok(r.result.balanced ? 'Balanced.' : 'Could not fully balance — check the equation.'); }
      else err(r.error ?? 'balance failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actSolution() {
    const conc = parseFloat(solConcentration);
    if (!Number.isFinite(conc) || conc <= 0) { err('Concentration required (mol/L, > 0).'); return; }
    setBusy('solution'); setFeedback(null);
    try {
      const r = await callMacro<SolutionResult>('solutionChemistry', { operation: 'pH', solution: { type: solType, concentration: conc } });
      if (r.ok && r.result) { setSolutionResult(r.result); markSigning('solution', r); pipe.publish('chem.solution', r.result, { label: `pH ${r.result.pH}` }); ok(`pH = ${r.result.pH} (${r.result.nature}).`); }
      else err(r.error ?? 'solution calc failed');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actMint() {
    setBusy('mint'); setFeedback(null);
    try {
      const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Chem — ${formula || 'lab'}`, tags: ['chem', 'lab', phResult?.classification].filter((t): t is string => !!t), source: 'chem:lab:mint', meta: { visibility: 'private', consent: { allowCitations: false }, chem: { formula, mw: mwResult, molarity: molarityResult, ph: phResult, dilution: dilutionResult, analysis: analyzeResult, reaction: balanceResult, solution: solutionResult } } }, 'formula', ['private']) });
      const id = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
      if (id) { setMintedDtuId(id); pipe.publish('chem.mintedDtuId', id, { label: `Lab DTU ${id.slice(0, 8)}…` }); ok(`Lab DTU ${id}`); } else err('No DTU id.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actDm() {
    if (!recipient.trim()) { err('Recipient required.'); return; }
    setBusy('dm'); setFeedback(null);
    const body = [`🧪 Chem bench`, '',
      // The sender's own words ride first when they wrote any — the bench
      // had no message field at all, so a DM could carry results but never
      // the note (or the marker string) the sender meant to send.
      dmMessage.trim() ? dmMessage.trim() : '',
      mwResult ? `${mwResult.formula}: ${mwResult.molecularWeight} g/mol` : '',
      molarityResult ? `M = ${molarityResult.molarity} mol/L` : '',
      phResult ? `pH = ${phResult.pH} (${phResult.classification})` : '',
      dilutionResult ? `Dilution: M1V1=M2V2 → ${dilutionResult.m1}×${dilutionResult.v1} = ${dilutionResult.m2}×${dilutionResult.v2}` : '',
      balanceResult ? `Reaction: ${balanceResult.equation}` : '',
      mintedDtuId ? `\n[DTU ${mintedDtuId}]` : '',
    ].filter(Boolean).join('\n');
    try {
      const messageId = await dmRecall.run(async () => {
        const r = await api.post('/api/social/dm', { toUserId: recipient.trim(), content: body });
        if (r.data?.ok === false) throw new Error(r.data?.error ?? 'send failed');
        return r.data?.message?.id as string;
      });
      if (messageId) { ok('Sent. 60s to recall.'); setRecipient(''); setDmMessage(''); }
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actPublish() {
    if (!mwResult) { err('Run MW first.'); return; }
    setBusy('publish'); setFeedback(null);
    let createdId: string | null = null;
    try {
      const id = await publishRecall.run(async () => {
        const r = await api.post('/api/lens/run', { domain: 'dtu', name: 'create', input: withContentLicense({ title: `Compound profile — ${formula}`, tags: ['chem', 'compound', 'public'], source: 'chem:compound:publish', meta: { visibility: 'public', consent: { allowCitations: true }, formula, mw: mwResult } }, 'formula', ['private', 'public_view', 'social_post']) });
        const newId = r.data?.result?.dtu?.id ?? r.data?.dtu?.id ?? r.data?.result?.id;
        if (!newId) throw new Error('No DTU id.');
        createdId = newId as string;
        const pub = await api.post(`/api/dtus/${encodeURIComponent(newId)}/publish`);
        if (pub.data?.ok === false) throw new Error(pub.data?.error ?? 'publish failed');
        return newId as string;
      });
      if (id) { setPublishedDtuId(id); pipe.publish('chem.publishedDtuId', id, { label: `Public compound ${id.slice(0, 8)}…` }); ok(`Published ${id} · 30s to recall.`); }
    } catch (e) {
      const m = pickMessage(e);
      // A council refusal used to land as the bare words "Council rejected
      // DTU" — a wall with no reason and no state. The lens cannot publish
      // the council's criteria (they are not disclosed to it), but it CAN
      // say what did and did not happen: the DTU was created and stays in
      // the user's private library; only the public listing was refused.
      err(createdId && /council/i.test(m)
        ? `${m} — your compound DTU ${createdId} was created and stays private; only the public listing was refused.`
        : m);
    } finally { setBusy(null); }
  }
  async function actAgent() {
    setBusy('agent'); setFeedback(null); setAgentReply(null);
    try {
      const task = `Chem bench review. ${mwResult ? `${mwResult.formula} → ${mwResult.molecularWeight} g/mol (largest contributor: ${mwResult.components[0]?.element} ${mwResult.components[0]?.percentMass}%).` : ''} ${phResult ? `pH ${phResult.pH} — ${phResult.classification}.` : ''} ${molarityResult ? `Solution at ${molarityResult.molarity} M.` : ''} Identify the most likely lab use case and one safety note. Plain text, 3 sentences max.`;
      const r = await api.post('/api/lens/run', { domain: 'chat_agent', name: 'do', input: { task, maxTurns: 3 } });
      const reply = readAgentReply(r.data);
      if (reply.ok) { setAgentReply(reply.text); ok('Brief ready.'); } else err(reply.reason);
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }

  const actions = [
    { id: 'eq' as ActionId, label: 'Flame T', desc: 'equilibrium (Cantera)', icon: FlaskConical, accent: '#ef4444', handler: actEquilibrium },
    { id: 'mw' as ActionId, label: 'MW', desc: 'molecular-weight', icon: Scale, accent: '#10b981', handler: actMW },
    { id: 'molarity' as ActionId, label: 'Molarity', desc: 'calc-molarity M=mol/L', icon: Beaker, accent: '#3b82f6', handler: actMolarity },
    { id: 'ph' as ActionId, label: 'pH', desc: 'calc-ph from conc.', icon: FlaskConical, accent: '#f59e0b', handler: actPh },
    { id: 'dilution' as ActionId, label: 'Dilution', desc: 'M1V1=M2V2', icon: Droplets, accent: '#06b6d4', handler: actDilution },
    { id: 'mint' as ActionId, label: mintedDtuId ? 'Saved' : 'Mint', desc: mintedDtuId || 'Private lab DTU', icon: Sparkles, accent: '#8b5cf6', handler: actMint },
    { id: 'dm' as ActionId, label: 'DM', desc: 'Send bench results', icon: Send, accent: '#f472b6', handler: actDm },
    { id: 'publish' as ActionId, label: publishedDtuId ? 'Published' : 'Publish', desc: publishedDtuId || 'Public compound', icon: Globe, accent: '#15803d', handler: actPublish },
    { id: 'agent' as ActionId, label: 'Brief', desc: 'Agent: use + safety', icon: Wand2, accent: '#eab308', handler: actAgent },
  ];

  return (
    <div className="rounded-lg border border-emerald-500/20 bg-zinc-950/60 p-3 space-y-3">
      <header className="flex items-center gap-2 border-b border-emerald-500/10 pb-2">
        <FlaskConical className="h-4 w-4 text-emerald-400" />
        <h3 className="text-sm font-semibold text-white">Chem bench</h3>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">analyze · balance · solution · molarity · pH · dilution</span>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-lime-400 font-semibold">Analyze (molecularAnalysis)</div>
          <div className="flex gap-1">
            <input type="text" aria-label="Analyze formula" value={analyzeFormula}onChange={(e) => setAnalyzeFormula(e.target.value)} className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-[11px] text-white font-mono" placeholder="C6H12O6" />
            <button type="button" disabled={!!busy} onClick={actAnalyze} className="px-2 rounded bg-lime-500/20 text-lime-300 hover:bg-lime-500/30 text-[11px] disabled:opacity-40">
              {busy === 'analyze' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Microscope className="w-3 h-3" />}
            </button>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-fuchsia-400 font-semibold">Balance (balanceReaction)</div>
          <div className="flex gap-1">
            <input type="text" aria-label="Balance equation" value={balanceEquation}onChange={(e) => setBalanceEquation(e.target.value)} className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-[11px] text-white font-mono" placeholder="H2 + O2 -> H2O" />
            <button type="button" disabled={!!busy} onClick={actBalance} className="px-2 rounded bg-fuchsia-500/20 text-fuchsia-300 hover:bg-fuchsia-500/30 text-[11px] disabled:opacity-40">
              {busy === 'balance' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
            </button>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-orange-400 font-semibold">Solution pH (solutionChemistry)</div>
          <div className="flex gap-1">
            <input type="text" aria-label="Solution concentration" value={solConcentration}onChange={(e) => setSolConcentration(e.target.value)} className="w-16 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-[11px] text-white font-mono" placeholder="mol/L" />
            <select aria-label="Solution type" value={solType}onChange={(e) => setSolType(e.target.value as typeof solType)} className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-1 py-1.5 text-[11px] text-white">
              <option value="strong-acid">strong acid</option>
              <option value="strong-base">strong base</option>
            </select>
            <button type="button" disabled={!!busy} onClick={actSolution} className="px-2 rounded bg-orange-500/20 text-orange-300 hover:bg-orange-500/30 text-[11px] disabled:opacity-40">
              {busy === 'solution' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Beaker className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">Compound</div>
          <input type="text" aria-label="Compound formula" value={formula}onChange={(e) => setFormula(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[12px] text-white font-mono" placeholder="C6H12O6" />
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-blue-400 font-semibold">Molarity (2 of 3)</div>
          <input type="text" aria-label="Molarity moles" value={molMoles}onChange={(e) => setMolMoles(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white font-mono" placeholder="moles" />
          <input type="text" aria-label="Molarity liters" value={molLiters}onChange={(e) => setMolLiters(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white font-mono" placeholder="liters" />
          <input type="text" aria-label="Molarity" value={molMolarity}onChange={(e) => setMolMolarity(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white font-mono" placeholder="molarity" />
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">pH</div>
          <input type="text" aria-label="pH concentration" value={phConcentration}onChange={(e) => setPhConcentration(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white font-mono" placeholder="concentration mol/L" />
          <select aria-label="pH kind" value={phKind}onChange={(e) => setPhKind(e.target.value as typeof phKind)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white">
            <option value="acid">acid</option>
            <option value="base">base</option>
            <option value="h_plus">[H+]</option>
            <option value="oh_minus">[OH-]</option>
          </select>
          <input type="text" aria-label="DM recipient" value={recipient}onChange={(e) => setRecipient(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white" placeholder="DM recipient" />
          <input type="text" value={dmMessage} onChange={(e) => setDmMessage(e.target.value)} className="w-full bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[11px] text-white" placeholder="Message (optional — sent with the bench results)" aria-label="DM message" />
          <div className="flex items-center gap-2 flex-wrap">
            <RecallSlot ctl={dmRecall} />
            <RecallSlot ctl={publishRecall} />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-cyan-400 font-semibold">Dilution (3 of 4)</div>
          <div className="grid grid-cols-2 gap-1">
            <input type="text" aria-label="Dilution M1" value={dilM1}onChange={(e) => setDilM1(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="M1" />
            <input type="text" aria-label="Dilution V1" value={dilV1}onChange={(e) => setDilV1(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="V1" />
            <input type="text" aria-label="Dilution M2" value={dilM2}onChange={(e) => setDilM2(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="M2" />
            <input type="text" aria-label="Dilution V2" value={dilV2}onChange={(e) => setDilV2(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="V2" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="text-[10px] uppercase tracking-wider text-red-400 font-semibold col-span-4">Flame temperature (Turns 3e reference at CH4, phi 1, 300 K, 1 atm)</div>
        <select aria-label="Equilibrium fuel" value={eqFuel} onChange={(e) => setEqFuel(e.target.value as 'CH4' | 'H2')} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white"><option value="CH4">CH4</option><option value="H2">H2</option></select>
        <input type="text" aria-label="Equivalence ratio phi" value={eqPhi} onChange={(e) => setEqPhi(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="phi" />
        <input type="text" aria-label="Initial temperature K" value={eqT0} onChange={(e) => setEqT0(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="T0 K" />
        <input type="text" aria-label="Initial pressure atm" value={eqP0} onChange={(e) => setEqP0(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-white font-mono" placeholder="P0 atm" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2">
        {actions.map(a => {
          const Icon = a.icon; const isBusy = busy === a.id;
          // The Brief Agent's run takes ~a minute; it used to disable all
          // eight bench actions behind its spinner (the F10 lockout). Its
          // wait no longer locks the calculators — only the agent's own
          // button stays disabled, and other actions still lock each other.
          const locked = busy === a.id || (!!busy && busy !== 'agent');
          return (
            <button key={a.id} type="button" disabled={locked} onClick={a.handler}
              className={cn('flex flex-col items-start gap-1.5 p-2.5 rounded-lg text-left border transition-all', 'bg-zinc-900/40 border-zinc-800 hover:bg-zinc-800/60 hover:border-zinc-700', 'disabled:opacity-40 disabled:cursor-not-allowed')}>
              <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ backgroundColor: a.accent + '20', color: a.accent }}>
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
              </div>
              <div className="text-[11px] font-semibold text-zinc-100 leading-tight">{a.label}</div>
              <div className="text-[10px] text-zinc-400 leading-tight line-clamp-2">{a.desc}</div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
        {eqResult && (
          <div className="rounded-md border border-red-500/30 bg-red-500/5 p-2.5" data-testid="eq-result">
            <div className="text-[10px] uppercase tracking-wider text-red-300 font-semibold">{eqResult.fuel} / air · phi {eqResult.phi} · {eqResult.T0} K · {eqResult.P0} atm</div>
            {typeof eqResult.adiabaticFlameTemperatureK === 'number'
              ? <div className="text-2xl font-bold text-red-300">{eqResult.adiabaticFlameTemperatureK} <span className="text-xs text-zinc-400">K adiabatic flame</span></div>
              : <div className="text-sm font-semibold text-zinc-300">Not computed{eqResult.reason ? ` — ${eqResult.reason}` : ''}</div>}
            <SigningStatus info={signing.eq} className="my-1" />
            {eqResult.reference && <div className="text-[10px] text-zinc-400">Reference: {eqResult.reference.case} — {eqResult.reference.value} ± {eqResult.reference.tolerance} {eqResult.reference.unit}{eqResult.verdict ? ` · ${eqResult.verdict.replace(/_/g, ' ')}` : ''}</div>}
          </div>
        )}
        {mwResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">{mwResult.formula}</div>
            <div className="text-2xl font-bold text-emerald-300">{mwResult.molecularWeight} <span className="text-xs text-zinc-400">g/mol</span></div>
            <SigningStatus info={signing.mw} className="my-1" />
            <div className="space-y-0.5 mt-1 max-h-24 overflow-y-auto">
              {mwResult.components.slice(0, 6).map((c, i) => <div key={i} className="text-[10px] text-zinc-400"><span className="font-mono text-emerald-200">{c.element}</span> ×{c.count} → {c.percentMass}%</div>)}
            </div>
          </div>
        )}
        {molarityResult && (
          <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-blue-300 font-semibold">Molarity</div>
            <div className="text-2xl font-bold text-blue-300">{molarityResult.molarity} <span className="text-xs text-zinc-400">M</span></div>
            <SigningStatus info={signing.molarity} className="my-1" />
            <div className="text-[10px] text-zinc-400">{molarityResult.moles} mol / {molarityResult.liters} L</div>
            <div className="text-[10px] text-zinc-400 font-mono">{molarityResult.formula}</div>
          </div>
        )}
        {phResult && (
          <div className={cn('rounded-md border p-2.5', phResult.classification === 'acidic' ? 'border-red-500/30 bg-red-500/5' : phResult.classification === 'basic' ? 'border-purple-500/30 bg-purple-500/5' : 'border-zinc-500/30 bg-zinc-500/5')}>
            <div className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">pH · {phResult.classification}</div>
            <div className="text-2xl font-bold" style={{ color: phResult.classification === 'acidic' ? '#f87171' : phResult.classification === 'basic' ? '#c084fc' : '#a1a1aa' }}>{phResult.pH}</div>
            <SigningStatus info={signing.ph} className="my-1" />
            <div className="text-[10px] text-zinc-400">pOH {phResult.pOH}</div>
            <div className="text-[10px] text-zinc-400">[H+]={phResult.hPlus.toExponential(2)}</div>
          </div>
        )}
        {dilutionResult && (
          <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">Dilution</div>
            <SigningStatus info={signing.dilution} className="my-1" />
            <div className="text-sm text-cyan-200 font-mono">M1={dilutionResult.m1}</div>
            <div className="text-sm text-cyan-200 font-mono">V1={dilutionResult.v1}</div>
            <div className="text-sm text-cyan-200 font-mono">M2={dilutionResult.m2}</div>
            <div className="text-sm text-cyan-200 font-mono">V2={dilutionResult.v2}</div>
          </div>
        )}
        {analyzeResult && (
          <div className="rounded-md border border-lime-500/30 bg-lime-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-lime-300 font-semibold">{analyzeResult.formula} · {analyzeResult.totalAtoms} atoms</div>
            <div className="text-xl font-bold text-lime-300">{analyzeResult.molecularWeight} <span className="text-xs text-zinc-400">g/mol</span></div>
            <SigningStatus info={signing.analyze} className="my-1" />
            <div className="text-[10px] text-zinc-400">Empirical: {analyzeResult.empiricalFormula}{analyzeResult.degreeOfUnsaturation != null && ` · DoU ${analyzeResult.degreeOfUnsaturation}`}</div>
          </div>
        )}
        {balanceResult && (
          <div className={cn('rounded-md border p-2.5', balanceResult.balanced ? 'border-fuchsia-500/30 bg-fuchsia-500/5' : 'border-red-500/30 bg-red-500/5')}>
            <div className="text-[10px] uppercase tracking-wider text-fuchsia-300 font-semibold">{balanceResult.balanced ? 'Balanced' : 'Unbalanced'}</div>
            <div className="text-sm text-fuchsia-200 font-mono">{balanceResult.equation}</div>
            <SigningStatus info={signing.balance} className="my-1" />
          </div>
        )}
        {solutionResult?.pH !== undefined && (
          <div className="rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-orange-300 font-semibold">pH · {solutionResult.nature}</div>
            <div className="text-xl font-bold text-orange-300">{solutionResult.pH}</div>
            <SigningStatus info={signing.solution} className="my-1" />
            <div className="text-[10px] text-zinc-400">pOH {solutionResult.pOH} · {solutionResult.type} @ {solutionResult.concentration} mol/L</div>
          </div>
        )}
      </div>

      {agentReply && (<div className="rounded-md border border-yellow-500/30 bg-yellow-500/5 p-3 max-h-60 overflow-y-auto"><div className="flex items-center gap-1.5 text-yellow-400 font-semibold mb-1.5 uppercase tracking-wider text-[10px]"><Wand2 className="w-3 h-3" /> Lab brief</div><pre className="whitespace-pre-wrap font-sans text-[11px] text-zinc-200 leading-relaxed">{agentReply}</pre></div>)}

      <AnimatePresence>
        {feedback && (<motion.div key={feedback.text} initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }} className={cn('px-3 py-2 rounded text-[11px] flex items-start gap-2 border', feedback.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-red-500/10 text-red-300 border-red-500/30')}>{feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}<span>{feedback.text}</span></motion.div>)}
      </AnimatePresence>
    </div>
  );
}
