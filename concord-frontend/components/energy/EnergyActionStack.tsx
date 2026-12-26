'use client';

/**
 * Energy Share — EIA rate, bill from that rate, a private snapshot DTU,
 * and a CSV copy of the loaded series.
 *
 * DM, public publish, and optimize are not energy actions. The panel
 * lists them as unavailable. It does not send a message, publish a DTU,
 * or call an agent.
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Zap, FileDown, Sparkles,
  Loader2, Check, AlertTriangle, TrendingUp, TrendingDown,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiHelpers, lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';
import { US_STATE_CODES } from '@/lib/us-states';
import {
  ABSENT_ENERGY_SHARE_ACTIONS,
  estimatedBillUsd,
  recordedMonthlyKwh,
} from './share-actions.mjs';

interface RateResult {
  state: string; sector: string;
  latest: { period: string; priceCentsPerKwh: number } | null;
  yearOverYearChangePct: number | null;
  monthlySeries: Array<{ period: string; priceCentsPerKwh: number }>;
}
interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }

async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('energy', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) {
    return data.result as MacroEnvelope<T>;
  }
  return data as MacroEnvelope<T>;
}

// Every state, and no stand-in: the person picks theirs (it used to open on California for everyone).
const STATES = US_STATE_CODES;

type Feedback = { kind: 'ok' | 'err'; text: string } | null;
type ActionId = 'mint' | 'csv';

function pickMessage(e: unknown): string {
  const ax = e as { response?: { data?: { error?: string } }; message?: string };
  return ax?.response?.data?.error ?? ax?.message ?? 'request failed';
}

export function EnergyActionStack() {
  const [state, setState] = useState('');
  const [sector, setSector] = useState<'RES' | 'COM' | 'IND'>('RES');
  const [monthlyKwh, setMonthlyKwh] = useState('800');
  const [rate, setRate] = useState<RateResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ActionId | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [snapshotDtuId, setSnapshotDtuId] = useState<string | null>(null);

  const load = useMutation({
    mutationFn: async () => callMacro<RateResult>('eia-electricity-rates', { state, sector }),
    onSuccess: (env) => {
      if (env.ok && env.result) {
        setRate(env.result); setLoadError(null);
        setSnapshotDtuId(null);
      } else { setRate(null); setLoadError(env.error || 'no rate data'); }
    },
    onError: (e) => { setRate(null); setLoadError(pickMessage(e)); },
  });

  const ok  = (text: string) => setFeedback({ kind: 'ok',  text });
  const err = (text: string) => setFeedback({ kind: 'err', text });

  const kwh = recordedMonthlyKwh(monthlyKwh);
  const billUsd = rate?.latest ? estimatedBillUsd(rate.latest.priceCentsPerKwh, kwh) : null;
  const billText = billUsd == null ? '—' : `$${billUsd.toFixed(2)}`;
  const yoy = rate?.yearOverYearChangePct;
  const yoyText = yoy != null ? `${yoy >= 0 ? '+' : ''}${yoy.toFixed(1)}%` : '—';

  async function actMint() {
    if (!rate?.latest) { err('Load a rate first.'); return; }
    if (kwh == null || billUsd == null) { err('Enter monthly kWh.'); return; }
    setBusy('mint'); setFeedback(null);
    try {
      const r = await lensRun({
        domain: 'dtu', name: 'create',
        input: withContentLicense({
          title: `Energy snapshot — ${state} ${sector} — ${rate.latest.period}`,
          tags: ['energy', 'eia', 'bill', `state:${state}`, `sector:${sector}`],
          source: 'energy:bill:snapshot',
          meta: {
            visibility: 'private',
            consent: { allowCitations: false },
            energy: {
              state, sector,
              period: rate.latest.period,
              priceCentsPerKwh: rate.latest.priceCentsPerKwh,
              monthlyKwh: kwh,
              estimatedBillUsd: billUsd,
              yearOverYearChangePct: yoy,
              monthlySeries: rate.monthlySeries,
            },
          },
        }, 'dataset', ['private']),
      });
      const dtu = r.data?.result?.dtu ?? r.data?.result;
      const id = dtu?.id ?? dtu?.dtuId;
      if (id) { setSnapshotDtuId(id); ok(`Snapshot saved as a private DTU ${id.slice(0, 8)}…`); }
      else err('No DTU id returned.');
    } catch (e) { err(pickMessage(e)); }
    finally { setBusy(null); }
  }

  async function actCsv() {
    if (!rate?.monthlySeries?.length) { err('Load a rate first.'); return; }
    setBusy('csv'); setFeedback(null);
    try {
      const header = 'period,priceCentsPerKwh';
      const rows = rate.monthlySeries.map(m => `${m.period},${m.priceCentsPerKwh}`);
      await navigator.clipboard.writeText([header, ...rows].join('\n'));
      ok(`${rate.monthlySeries.length} months copied as CSV.`);
    } catch { err('Clipboard write blocked.'); }
    finally { setBusy(null); }
  }

  const actions: Array<{ id: ActionId; label: string; desc: string; icon: React.ComponentType<{ className?: string }>; accent: string; handler: () => void; disabled?: boolean }> = [
    { id: 'mint', label: snapshotDtuId ? 'Snapshot saved' : 'Mint snapshot', desc: snapshotDtuId ? `Private DTU ${snapshotDtuId.slice(0, 8)}…` : 'Private DTU with this rate and bill', icon: Sparkles, accent: '#06b6d4', handler: actMint, disabled: !rate?.latest || kwh == null || !!snapshotDtuId },
    { id: 'csv', label: 'Copy CSV', desc: rate?.monthlySeries.length ? `${rate.monthlySeries.length} months → clipboard` : '—', icon: FileDown, accent: '#3b82f6', handler: actCsv, disabled: !rate?.monthlySeries.length },
  ];

  return (
    <div className="rounded-lg border border-cyan-500/20 bg-zinc-950/60 p-3 space-y-3">
      <header className="flex items-center gap-2 border-b border-cyan-500/10 pb-2">
        <Zap className="h-4 w-4 text-amber-400" />
        <h3 className="text-sm font-semibold text-white">Energy actions</h3>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
          {rate?.latest ? 'eia · live' : 'eia'}
        </span>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">State</label>
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label="State" className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white font-mono">
          <option value="">Pick a state</option>
          {STATES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <label className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Sector</label>
        <select value={sector} onChange={(e) => setSector(e.target.value as typeof sector)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white">
          <option value="RES">Residential</option>
          <option value="COM">Commercial</option>
          <option value="IND">Industrial</option>
        </select>
        <label className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">kWh/mo</label>
        <input type="text" inputMode="numeric" value={monthlyKwh} onChange={(e) => setMonthlyKwh(e.target.value.replace(/\D/g, ''))} aria-label="Monthly kWh" className="w-20 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400/40" />
        <button type="button" onClick={() => load.mutate()} disabled={load.isPending || !state} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-50">
          {load.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Load rate'}
        </button>
      </div>

      {loadError && (
        <div className="px-2 py-1.5 rounded bg-red-500/10 border border-red-500/30 text-[11px] text-red-300">{loadError}</div>
      )}

      {rate?.latest && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-lg border-2 border-amber-500/40 bg-zinc-900/60 p-3">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Rate</div>
            <div className="text-2xl font-bold text-amber-300">{rate.latest.priceCentsPerKwh.toFixed(2)}<span className="text-sm ml-1">¢/kWh</span></div>
            <div className="text-[11px] text-zinc-400 font-mono">{rate.latest.period}</div>
          </div>
          <div className="rounded-lg border border-emerald-500/30 bg-zinc-900/60 p-3">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Est. monthly bill</div>
            <div className="text-2xl font-bold text-emerald-300">{billText}</div>
            <div className="text-[11px] text-zinc-400">{kwh == null ? 'kWh not recorded' : `at ${kwh} kWh`}</div>
          </div>
          <div className={cn('rounded-lg border bg-zinc-900/60 p-3', yoy == null ? 'border-zinc-700' : yoy >= 0 ? 'border-rose-500/30' : 'border-emerald-500/30')}>
            <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">YoY change</div>
            <div className={cn('text-2xl font-bold flex items-center gap-1', yoy == null ? 'text-zinc-300' : yoy >= 0 ? 'text-rose-300' : 'text-emerald-300')}>
              {yoy == null ? '—' : (yoy >= 0 ? <TrendingUp className="w-5 h-5" /> : <TrendingDown className="w-5 h-5" />)}
              {yoyText}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono">vs. last year</div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {actions.map(a => {
          const Icon = a.icon;
          const isBusy = busy === a.id;
          return (
            <button
              key={a.id} type="button"
              disabled={a.disabled || !!busy}
              onClick={a.handler}
              className={cn(
                'group flex flex-col items-start gap-1.5 p-2.5 rounded-lg text-left border transition-all',
                'bg-zinc-900/40 border-zinc-800',
                'hover:bg-zinc-800/60 hover:border-zinc-700',
                'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-zinc-900/40 disabled:hover:border-zinc-800',
                'focus:outline-none focus:ring-2 focus:ring-amber-400/40',
              )}
            >
              <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ backgroundColor: a.accent + '20', color: a.accent }}>
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
              </div>
              <div className="text-[12px] font-semibold text-zinc-100 leading-tight">{a.label}</div>
              <div className="text-[10px] text-zinc-400 leading-tight line-clamp-2">{a.desc}</div>
            </button>
          );
        })}
      </div>

      <section aria-label="Not energy actions" className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-2">
        <h4 className="text-[10px] uppercase tracking-wider text-lattice-muted font-semibold">Not on this lens</h4>
        <ul className="mt-1 space-y-1">
          {ABSENT_ENERGY_SHARE_ACTIONS.map((a) => (
            <li key={a.id} className="flex items-baseline justify-between gap-3 rounded px-1 py-1">
              <span className="text-[12px] text-zinc-300">{a.label}</span>
              <span className="text-[10px] text-lattice-muted text-right">{a.reason}</span>
            </li>
          ))}
        </ul>
      </section>

      <AnimatePresence>
        {feedback && (
          <motion.div
            key={feedback.text}
            initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }}
            className={cn(
              'px-3 py-2 rounded text-[11px] flex items-start gap-2 border',
              feedback.kind === 'ok'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-red-500/10 text-red-300 border-red-500/30',
            )}
          >
            {feedback.kind === 'ok' ? <Check className="h-3 w-3 mt-0.5" /> : <AlertTriangle className="h-3 w-3 mt-0.5" />}
            <span>{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
