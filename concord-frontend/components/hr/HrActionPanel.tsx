'use client';

/**
 * HrActionPanel — people calculators.
 * Turnover rate, interview scorecard and a PTO balance for one person.
 * Pay benchmarks are not shown: there is no wage data source wired in,
 * so the app says so instead of inventing a figure (see Labour data).
 */

import { useState } from 'react';
import { Users, TrendingDown, ClipboardList, Calendar, Loader2, Check, AlertTriangle } from 'lucide-react';
import { apiHelpers } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePipe } from '@/components/panel-polish';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('hr', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'No answer came back.' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) {
    return data.result as MacroEnvelope<T>;
  }
  return data as MacroEnvelope<T>;
}

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'turnover' | 'interview' | 'pto';

function pickMessage(e: unknown): string {
  const ax = e as { response?: { data?: { error?: string } }; message?: string };
  return ax?.response?.data?.error ?? ax?.message ?? 'The request failed. Try again.';
}

interface TurnoverResult { ratePct?: number; benchmarkPct?: number; topReason?: string; band?: string }
interface InterviewResult { totalScore?: number; passingScore?: number; recommendation?: string; topStrengths?: string[]; topWeaknesses?: string[] }
interface PtoResult { accrued?: number; used?: number; remaining?: number; rolloverDate?: string }

const field = 'bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-[12px] text-white';

export function HrActionPanel() {
  const [headcount, setHeadcount] = useState('');
  const [leavers, setLeavers] = useState('');
  const [candidateName, setCandidateName] = useState('');
  const [scores, setScores] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [annualPtoDays, setAnnualPtoDays] = useState('');

  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [turnoverResult, setTurnoverResult] = useState<TurnoverResult | null>(null);
  const [interviewResult, setInterviewResult] = useState<InterviewResult | null>(null);
  const [ptoResult, setPtoResult] = useState<PtoResult | null>(null);

  const ok = (t: string) => setFeedback({ kind: 'ok', text: t });
  const err = (t: string) => setFeedback({ kind: 'err', text: t });
  const pipe = usePipe();

  async function actTurnover() {
    const h = parseInt(headcount, 10), l = parseInt(leavers, 10);
    if (![h, l].every(Number.isFinite)) { err('Enter how many people you have and how many left.'); return; }
    setBusy('turnover'); setFeedback(null);
    try {
      const r = await callMacro<TurnoverResult>('turnoverAnalysis', { headcount: h, leaversLast12Months: l });
      if (r.ok && r.result) { setTurnoverResult(r.result); pipe.publish('hr.turnover', r.result, { label: `Turnover ${r.result.ratePct}%` }); ok(`Turnover: ${r.result.ratePct}%.`); } else err(r.error ?? 'Could not work out turnover.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actInterview() {
    if (!candidateName.trim()) { err('Enter the candidate name.'); return; }
    if (!scores.trim()) { err('Enter scores, one per line, like "communication 4".'); return; }
    const parsed: Record<string, number> = {};
    scores.split('\n').forEach(l => { const m = l.trim().match(/^(\S+)\s+(\d+)$/); if (m) parsed[m[1]] = parseInt(m[2], 10); });
    setBusy('interview'); setFeedback(null);
    try {
      const r = await callMacro<InterviewResult>('interviewScorecard', { candidate: candidateName.trim(), scores: parsed });
      if (r.ok && r.result) { setInterviewResult(r.result); pipe.publish('hr.interview', r.result, { label: `Advice: ${r.result.recommendation}` }); ok(`Advice: ${r.result.recommendation}.`); } else err(r.error ?? 'Could not score the interview.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }
  async function actPto() {
    if (!employeeId.trim()) { err('Enter a person to look up.'); return; }
    const a = parseInt(annualPtoDays, 10);
    if (!Number.isFinite(a)) { err('Enter the days of time off per year.'); return; }
    setBusy('pto'); setFeedback(null);
    try {
      const r = await callMacro<PtoResult>('ptoBalance', { employeeId: employeeId.trim(), annualDays: a });
      if (r.ok && r.result) { setPtoResult(r.result); pipe.publish('hr.pto', r.result, { label: `${r.result.remaining} days left` }); ok(`${r.result.remaining} days left.`); } else err(r.error ?? 'Could not work out the balance.');
    } catch (e) { err(pickMessage(e)); } finally { setBusy(null); }
  }

  const actions = [
    { id: 'turnover' as ActionId, label: 'Turnover', desc: 'Rate over 12 months, against a typical band', icon: TrendingDown, accent: '#ef4444', handler: actTurnover },
    { id: 'interview' as ActionId, label: 'Interview', desc: 'Score a candidate and get advice', icon: ClipboardList, accent: '#8b5cf6', handler: actInterview },
    { id: 'pto' as ActionId, label: 'Time off', desc: 'Earned, used and left for one person', icon: Calendar, accent: '#06b6d4', handler: actPto },
  ];

  return (
    <div className="rounded-lg border border-blue-500/20 bg-zinc-950/60 p-3 space-y-3">
      <header className="flex items-center gap-2 border-b border-blue-500/10 pb-2">
        <Users className="h-4 w-4 text-blue-400" />
        <h3 className="text-sm font-semibold text-white">People calculators</h3>
      </header>

      <p className="text-[11px] text-zinc-400">
        Pay benchmarks are not shown here: no wage data source is connected, and a made-up number would be worse than none.
        Look up real wages in Labour data.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        <input aria-label="People on the team" type="text" inputMode="numeric" value={headcount} onChange={(e) => setHeadcount(e.target.value.replace(/\D/g, ''))} className={cn(field, 'font-mono')} placeholder="People on the team" />
        <input aria-label="People who left in the last 12 months" type="text" inputMode="numeric" value={leavers} onChange={(e) => setLeavers(e.target.value.replace(/\D/g, ''))} className={cn(field, 'font-mono')} placeholder="Left in last 12 months" />
        <input aria-label="Candidate name" type="text" value={candidateName} onChange={(e) => setCandidateName(e.target.value)} className={field} placeholder="Candidate name" />
        <input aria-label="Person to look up" type="text" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={field} placeholder="Person's name or ID" />
        <input aria-label="Days of time off per year" type="text" inputMode="numeric" value={annualPtoDays} onChange={(e) => setAnnualPtoDays(e.target.value.replace(/\D/g, ''))} className={cn(field, 'font-mono')} placeholder="Days off per year" />
      </div>

      <div>
        <label htmlFor="hr-calc-scores" className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold mb-1 block">Interview scores, one per line (name, then 1 to 5)</label>
        <textarea id="hr-calc-scores" value={scores} onChange={(e) => setScores(e.target.value)} rows={4} placeholder={'communication 4\ntechnical 5'} className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-blue-200 font-mono focus:outline-none focus:ring-2 focus:ring-blue-400/40 resize-none" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {actions.map(a => {
          const Icon = a.icon; const isBusy = busy === a.id;
          return (
            <button key={a.id} type="button" disabled={!!busy} onClick={a.handler}
              className="flex flex-col items-start gap-1.5 p-2.5 rounded-lg text-left border bg-zinc-900/40 border-zinc-800 hover:bg-zinc-800/60 hover:border-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed">
              <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ backgroundColor: a.accent + '20', color: a.accent }}>
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
              </div>
              <div className="text-[11px] font-semibold text-zinc-100 leading-tight">{a.label}</div>
              <div className="text-[10px] text-zinc-400 leading-tight">{a.desc}</div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {turnoverResult && (
          <div className={cn('rounded-md border p-2.5', (turnoverResult.ratePct ?? 0) > 20 ? 'border-rose-500/40 bg-rose-500/5' : (turnoverResult.ratePct ?? 0) > 10 ? 'border-amber-500/40 bg-amber-500/5' : 'border-emerald-500/40 bg-emerald-500/5')}>
            <div className="text-[10px] uppercase tracking-wider text-rose-300 font-semibold">Turnover ({turnoverResult.band})</div>
            <div className="text-2xl font-bold text-zinc-100">{turnoverResult.ratePct}%</div>
            <div className="text-[10px] text-zinc-400">typical {turnoverResult.benchmarkPct}%</div>
            {turnoverResult.topReason && <div className="text-[11px] text-zinc-300">Top reason: {turnoverResult.topReason}</div>}
          </div>
        )}
        {interviewResult && (
          <div className={cn('rounded-md border p-2.5', interviewResult.recommendation === 'hire' || interviewResult.recommendation === 'strong-hire' ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-amber-500/40 bg-amber-500/5')}>
            <div className="text-[10px] uppercase tracking-wider text-purple-300 font-semibold">{candidateName}</div>
            <div className="text-lg font-bold text-purple-300 capitalize">{interviewResult.recommendation}</div>
            <div className="text-[10px] text-zinc-400">score {interviewResult.totalScore}, pass mark {interviewResult.passingScore}</div>
            {interviewResult.topStrengths?.length ? <div className="text-[11px] text-emerald-300">Strong: {interviewResult.topStrengths.join(', ')}</div> : null}
            {interviewResult.topWeaknesses?.length ? <div className="text-[11px] text-amber-300">Weak: {interviewResult.topWeaknesses.join(', ')}</div> : null}
          </div>
        )}
        {ptoResult && (
          <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">Time off · {employeeId}</div>
            <div className="text-2xl font-bold text-cyan-300">{ptoResult.remaining} days</div>
            <div className="text-[10px] text-zinc-400">earned {ptoResult.accrued} · used {ptoResult.used}</div>
            {ptoResult.rolloverDate && <div className="text-[10px] text-amber-300">carries over: {ptoResult.rolloverDate}</div>}
          </div>
        )}
      </div>

      <div role="status" aria-live="polite">
        {feedback && (
          <div className={cn('px-3 py-2 rounded text-[11px] flex items-start gap-2 border', feedback.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-red-500/10 text-red-300 border-red-500/30')}>
            {feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
