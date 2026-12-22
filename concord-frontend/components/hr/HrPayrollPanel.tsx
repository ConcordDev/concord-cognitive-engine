'use client';

/**
 * HrPayrollPanel — the Pay Window. Pay is CALCULATED from the people and the approved clock hours;
 * nothing here moves money. Flow: pick the period, preview the table, confirm to save. A saved run
 * can be voided, its stubs opened as a PDF, and the run exported as CSV.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Eye, FileText, ChevronLeft, Download, Ban } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { downloadFile, fmtDay, hoursHm, plural, usd } from './hrFormat';

interface Stub {
  employeeId: string; employeeName: string; grossPay: number; payType?: 'hourly' | 'salary';
  // stateTax is null when no state rate was entered: it is EXCLUDED, never zero.
  federalTax: number; stateTax: number | null; socialSecurity: number;
  medicare: number; totalDeductions: number; netPay: number;
  regularHours?: number; overtimeHours?: number; pendingShifts?: number; pendingHours?: number;
  noHours?: boolean; proratedFraction?: number; rate?: number;
}
interface PayRun {
  id: string; periodLabel: string; periodStart?: string; periodEnd?: string; payDate: string; frequency: string;
  headcount: number; stubs: Stub[]; totalGross: number;
  totalDeductions: number; totalNet: number; status: string; createdAt: string;
  disclaimer?: string; voidedAt?: string;
  assumptions?: { stateTaxRate?: { value: number | null; note?: string } };
}

const FREQUENCIES = ['weekly', 'biweekly', 'semimonthly', 'monthly'];
const input = 'bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100';

export function HrPayrollPanel() {
  const [runs, setRuns] = useState<PayRun[]>([]);
  const [ytdNet, setYtdNet] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ frequency: 'biweekly', payDate: '', periodStart: '', periodEnd: '', statePct: '' });
  const [preview, setPreview] = useState<PayRun | null>(null);
  const [openRun, setOpenRun] = useState<PayRun | null>(null);
  const [voidArmed, setVoidArmed] = useState(false);

  const refresh = useCallback(async () => {
    const r = await lensRun('hr', 'payroll-list', {});
    if (r.data?.ok) {
      setRuns((r.data.result?.runs as PayRun[]) || []);
      setYtdNet((r.data.result?.ytdNet as number) || 0);
    }
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const params = () => ({
    frequency: form.frequency,
    payDate: form.payDate || undefined,
    periodStart: form.periodStart || undefined,
    periodEnd: form.periodEnd || undefined,
    stateTaxRate: form.statePct.trim() === '' ? undefined : Number(form.statePct) / 100,
  });

  const runPreview = async () => {
    if (!form.payDate) { setError('Pick the pay date first.'); return; }
    setBusy(true);
    const r = await lensRun('hr', 'payroll-preview', params());
    setBusy(false);
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not calculate this pay run.'); return; }
    setError(null);
    setPreview(r.data?.result?.run as PayRun);
  };

  const confirmRun = async () => {
    setBusy(true);
    const r = await lensRun('hr', 'payroll-run', { ...params(), confirm: true });
    setBusy(false);
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not save this pay run.'); return; }
    setError(null);
    setPreview(null);
    setForm({ frequency: 'biweekly', payDate: '', periodStart: '', periodEnd: '', statePct: '' });
    await refresh();
  };

  const voidRun = async (run: PayRun) => {
    if (!voidArmed) { setVoidArmed(true); return; }
    const r = await lensRun('hr', 'payroll-void', { runId: run.id });
    setVoidArmed(false);
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not void this run.'); return; }
    setOpenRun(r.data?.result?.run as PayRun);
    await refresh();
  };

  const csv = async (run: PayRun) => {
    const r = await lensRun('hr', 'payroll-export', { runId: run.id });
    const res = r.data?.result;
    if (r.data?.ok && res) downloadFile(res.fileName, res.mime, res.csv);
  };
  const stubPdf = async (run: PayRun, employeeId: string) => {
    const r = await lensRun('hr', 'payroll-stub-pdf', { runId: run.id, employeeId });
    const res = r.data?.result;
    if (r.data?.ok && res) downloadFile(res.fileName, res.mime, res.base64, true);
    else setError(r.data?.error || 'Could not make the PDF.');
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  const table = (run: PayRun, onStub?: (s: Stub) => void) => (
    <div className="overflow-x-auto pc-stub pc-stub-body">
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-zinc-400 text-left border-b border-zinc-800">
            <th className="py-1.5 pr-2">Employee</th>
            <th className="py-1.5 px-2 text-right">Hours</th>
            <th className="py-1.5 px-2 text-right">Gross</th>
            <th className="py-1.5 px-2 text-right">Federal</th>
            <th className="py-1.5 px-2 text-right">State</th>
            <th className="py-1.5 px-2 text-right">Soc. Sec.</th>
            <th className="py-1.5 px-2 text-right">Medicare</th>
            <th className="py-1.5 pl-2 text-right">Net (calculated)</th>
          </tr>
        </thead>
        <tbody>
          {run.stubs.map((s) => (
            <tr key={s.employeeId} className="border-b border-zinc-900 text-zinc-300">
              <td className="py-1.5 pr-2 text-zinc-100">
                {onStub ? (
                  <button type="button" onClick={() => onStub(s)} className="underline decoration-dotted hover:text-white" aria-label={`Download ${s.employeeName}'s pay stub as PDF`}>{s.employeeName}</button>
                ) : s.employeeName}
                {s.noHours && <span className="ml-1 text-amber-300">no hours</span>}
                {!!s.pendingShifts && <span className="ml-1 text-amber-300">{plural(s.pendingShifts, 'shift')} waiting for approval, not paid</span>}
                {s.proratedFraction != null && s.proratedFraction < 1 && <span className="ml-1 text-zinc-400">prorated {Math.round(s.proratedFraction * 100)}%</span>}
              </td>
              <td className="py-1.5 px-2 text-right tabular-nums">{s.payType === 'hourly' ? `${hoursHm((s.regularHours || 0) + (s.overtimeHours || 0))}${s.overtimeHours ? ` (${hoursHm(s.overtimeHours)} OT)` : ''}` : 'salary'}</td>
              <td className="py-1.5 px-2 text-right tabular-nums">{usd(s.grossPay)}</td>
              <td className="py-1.5 px-2 text-right tabular-nums text-rose-300">{usd(s.federalTax)}</td>
              <td className="py-1.5 px-2 text-right tabular-nums text-rose-300">{s.stateTax == null ? 'not included' : usd(s.stateTax)}</td>
              <td className="py-1.5 px-2 text-right tabular-nums text-rose-300">{usd(s.socialSecurity)}</td>
              <td className="py-1.5 px-2 text-right tabular-nums text-rose-300">{usd(s.medicare)}</td>
              <td className="py-1.5 pl-2 text-right tabular-nums text-emerald-300 font-semibold">{usd(s.netPay)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const header = (run: PayRun) => (
    <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 pc-stub pc-stub-head">
      <span className="pc-calc-stamp" aria-hidden="true">Calculated<br />not paid</span>
      <h3 className="text-sm font-bold text-zinc-100">
        Period {fmtDay(run.periodStart)}–{fmtDay(run.periodEnd)} · Pay date {fmtDay(run.payDate)}
        {run.status === 'voided' && <span className="ml-2 text-xs text-rose-300">Voided</span>}
      </h3>
      <p className="text-[11px] text-zinc-400">{run.frequency} · {plural(run.headcount, 'person', 'people')}</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mt-2">
        <Metric label="Gross" value={usd(run.totalGross)} />
        <Metric label="Deductions" value={usd(run.totalDeductions)} tone="rose" />
        <Metric label="Net (calculated)" value={usd(run.totalNet)} tone="emerald" />
      </div>
      {run.assumptions?.stateTaxRate?.value == null && (
        <p className="mt-2 text-[11px] text-amber-300/90">State tax is not included. Enter a state rate to include it.</p>
      )}
      <p className="mt-2 text-[11px] text-zinc-400">{run.disclaimer || 'Estimates from IRS tables for 2026. Check with your payroll provider before paying. This only calculates; it does not move money.'}</p>
    </div>
  );

  if (preview) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setPreview(null)} className="flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
          <ChevronLeft className="w-3.5 h-3.5" /> Back to the period
        </button>
        {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}
        <p className="text-xs text-zinc-300">Preview. Nothing is saved until you confirm.</p>
        {header(preview)}
        {table(preview)}
        <div className="flex gap-2">
          <button type="button" onClick={confirmRun} disabled={busy}
            className="px-3 py-1.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-lg">
            {busy ? 'Saving…' : 'Confirm and save this pay run'}
          </button>
          <button type="button" onClick={() => setPreview(null)} className="px-3 py-1.5 text-xs text-zinc-300 border border-zinc-700 rounded-lg">Cancel</button>
        </div>
      </div>
    );
  }

  if (openRun) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => { setOpenRun(null); setVoidArmed(false); }} className="flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
          <ChevronLeft className="w-3.5 h-3.5" /> Pay runs
        </button>
        {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}
        {header(openRun)}
        {table(openRun, openRun.status === 'voided' ? undefined : (s) => void stubPdf(openRun, s.employeeId))}
        <div className="flex gap-2">
          <button type="button" onClick={() => csv(openRun)} className="flex items-center gap-1 px-3 py-1.5 text-xs text-zinc-200 border border-zinc-700 rounded-lg">
            <Download className="w-3.5 h-3.5" /> Download CSV
          </button>
          {openRun.status !== 'voided' && (
            <button type="button" onClick={() => voidRun(openRun)}
              className={cn('flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border', voidArmed ? 'border-rose-500 text-rose-200 bg-rose-950/50' : 'border-zinc-700 text-zinc-300')}>
              <Ban className="w-3.5 h-3.5" /> {voidArmed ? 'Void this run? Click again' : 'Void this run'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}
      <p className="text-[11px] text-zinc-400">Pay is worked out from each person&apos;s pay type and the clock hours you have approved. This calculates only; it does not pay anyone or file taxes.</p>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
        <label className="text-[10px] text-zinc-400">Frequency
          <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className={cn(input, 'w-full mt-0.5')}>
            {FREQUENCIES.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="text-[10px] text-zinc-400">Pay date
          <input type="date" value={form.payDate} onChange={(e) => setForm({ ...form, payDate: e.target.value })} className={cn(input, 'w-full mt-0.5')} />
        </label>
        <label className="text-[10px] text-zinc-400">Period start (optional)
          <input type="date" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} className={cn(input, 'w-full mt-0.5')} />
        </label>
        <label className="text-[10px] text-zinc-400">Period end (optional)
          <input type="date" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} className={cn(input, 'w-full mt-0.5')} />
        </label>
        <label className="text-[10px] text-zinc-400">State tax % (optional)
          <input inputMode="decimal" placeholder="not included" value={form.statePct} onChange={(e) => setForm({ ...form, statePct: e.target.value })} className={cn(input, 'w-full mt-0.5')} />
        </label>
      </div>
      <div className="flex items-center justify-between">
        <button type="button" onClick={runPreview} disabled={busy}
          className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-lg">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Preview pay run
        </button>
        <span className="text-[11px] text-zinc-400">YTD net (calculated): <span className="text-emerald-300 font-semibold">{usd(ytdNet)}</span></span>
      </div>

      <section>
        <h3 className="text-xs font-semibold text-zinc-300 mb-2">Saved pay runs</h3>
        {runs.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No pay runs saved yet. Add people with a pay rate, approve their clock hours, then preview a run.</p>
        ) : (
          <ul className="space-y-1">
            {runs.map((run) => (
              <li key={run.id}>
                <button type="button" onClick={() => setOpenRun(run)}
                  className="w-full text-left flex items-center justify-between bg-zinc-900/70 border border-zinc-800 rounded-lg px-3 py-2 hover:border-zinc-700">
                  <div className="flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-emerald-400" />
                    <div>
                      <p className="text-xs text-zinc-100">Period {fmtDay(run.periodStart)}–{fmtDay(run.periodEnd)} · Pay date {fmtDay(run.payDate)}</p>
                      <p className="text-[10px] text-zinc-400">{run.frequency} · {plural(run.headcount, 'person', 'people')}{run.status === 'voided' ? ' · voided' : ''}</p>
                    </div>
                  </div>
                  <span className={cn('text-xs font-semibold', run.status === 'voided' ? 'text-zinc-400 line-through' : 'text-emerald-300')}>{usd(run.totalNet)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'emerald' | 'rose' }) {
  return (
    <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-center">
      <p className={cn('text-sm font-bold', tone === 'emerald' ? 'text-emerald-300' : tone === 'rose' ? 'text-rose-300' : 'text-zinc-100')}>{value}</p>
      <p className="text-[10px] text-zinc-400 uppercase tracking-wide">{label}</p>
    </div>
  );
}
