'use client';

/**
 * Analytics — The Green-Bar (approved look 2026-12-22 09:07 ET).
 * Rooms once: Tables · Procedures · Results · Reports · Reproduce.
 * Pale green fanfold, tractor-feed holes, dot-matrix graphite, olive
 * sole action. Procedures compute real aggregates from the actor's
 * tracked-event tables; seed + input hash print on every sheet;
 * REPRODUCED overstrike only when a re-run returns identical numbers.
 * A bound Concord Local folder is separate: raw rows never leave the
 * device there, aggregates only return — labelled where it appears.
 */
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { AnalyticsTools } from './AnalyticsTools';
import './greenbar.css';

const TABS = ['Tables', 'Procedures', 'Results', 'Reports', 'Reproduce', 'Explore'] as const;
type Tab = (typeof TABS)[number];
const OLIVE = 'var(--gb-olive)';
const PROCEDURES = [
  ['describe', 'Describe', 'Distribution of one numeric property'],
  ['ttest', 't-test', 'Compare means of two groups (Welch)'],
  ['anova', 'ANOVA', 'Compare means of 3+ groups'],
  ['regression', 'Regression', 'Relationship between two numeric properties'],
] as const;

async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun('analytics', action, input);
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(d?.message || d?.error || 'That did not work.');
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(payload.message || payload.error || 'That did not work.');
  return payload;
}
const fmt = (v: any) => v == null || v === '' ? '—'
  : typeof v === 'number'
    ? (v !== 0 && (Math.abs(v) < 0.0001 || Math.abs(v) >= 1e15)
      // tiny/huge values never print as 0, and big-base values keep
      // enough figures that min < max stays true on the sheet
      ? v.toPrecision(17).replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '$1')
      : v.toLocaleString([], { maximumFractionDigits: 10 }))
    : String(v);
// null is truly undefined (0/0); "Infinity" is infinite — never conflated
const fmtU = (v: any) => v == null ? 'undefined'
  : v === 'Infinity' ? '∞ (infinite)'
  : v === '-Infinity' ? '-∞ (infinite)'
  : fmt(v);
const fmtDate = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

function Sheet({ run: r }: { run: any }) {
  if (!r) return (
    <div className="rounded-xl border border-[color:var(--gb-line)] bg-[color:var(--gb-paper)] p-6 font-mono text-sm">
      <p className="font-bold tracking-wide">NO PROCEDURE PRINTED YET</p>
      <p className="mt-2 opacity-75">Import or track a table, choose a procedure, and run it.
        The sheet prints n, excluded rows, method, seed and input hash — numbers computed
        from your rows, never illustrative.</p>
    </div>
  );
  const res = r.result || {};
  const last = (r.history || [])[r.history.length - 1];
  const reproduced = Boolean(last?.reproduced);
  return (
    <div className="relative overflow-hidden rounded-md border border-[color:var(--gb-line-2)] shadow-[0_2px_0_var(--gb-shadow-2)]"
      style={{ background: 'repeating-linear-gradient(0deg,var(--gb-bar-2) 0 26px,var(--gb-bar) 26px 52px)' }}>
      <div aria-hidden="true" className="absolute inset-y-0 left-0 w-6 border-r border-dashed border-[color:var(--gb-line-2)]"
        style={{ backgroundImage: 'radial-gradient(circle at 50% 13px, var(--gb-hole) 4.5px, var(--gb-hole-edge) 5px, transparent 6px)', backgroundSize: '100% 26px' }} />
      <div aria-hidden="true" className="absolute inset-y-0 right-0 w-6 border-l border-dashed border-[color:var(--gb-line-2)]"
        style={{ backgroundImage: 'radial-gradient(circle at 50% 13px, var(--gb-hole) 4.5px, var(--gb-hole-edge) 5px, transparent 6px)', backgroundSize: '100% 26px' }} />
      <div className="relative px-9 py-5 font-mono text-[12px] leading-relaxed text-[color:var(--gb-ink)] sm:px-11 sm:text-[13px]">
        <p className="flex flex-wrap justify-between gap-2 font-bold tracking-wide">
          <span>PROC {String(r.procedure).toUpperCase()} · TABLE {r.table} · N = {r.n}</span>
          <span>SEED {r.seed}</span>
        </p>
        <p className="mt-1 border-y border-dashed border-[color:var(--gb-ink-3)] py-1 text-[12px]">
          RUN {fmtDate(r.at)} · HASH {String(r.inputHash).slice(0, 8)}…{String(r.inputHash).slice(-4)}
          {' '}· {r.excluded} OF {r.tableRows} ROWS EXCLUDED (MISSING / NON-NUMERIC / OTHER GROUP)
        </p>
        {Array.isArray(res.groups) && (
          <table className="mt-3 w-full text-left">
            <thead><tr className="border-b border-dashed border-[color:var(--gb-ink-3)]">
              <th className="py-1 pr-2">GROUP</th><th className="py-1 pr-2">N</th>
              <th className="py-1 pr-2">MEAN</th><th className="py-1 pr-2">SD</th><th className="py-1">SE</th>
            </tr></thead>
            <tbody>{res.groups.map((g: any) => (
              <tr key={g.label}><td className="py-1 pr-2 font-bold">{g.label}</td>
                <td className="py-1 pr-2">{g.n}</td><td className="py-1 pr-2">{fmt(g.mean)}</td>
                <td className="py-1 pr-2">{fmt(g.sd)}</td><td className="py-1">{fmt(g.se)}</td></tr>
            ))}</tbody>
          </table>
        )}
        {r.procedure === 'describe' && (
          <div className="mt-3">
            <p>MEAN {fmt(res.mean)} · SD {fmt(res.sd)} · SE {fmt(res.se)} · MEDIAN {fmt(res.median)}</p>
            <p>Q1 {fmt(res.q1)} · Q3 {fmt(res.q3)} · MIN {fmt(res.min)} · MAX {fmt(res.max)}</p>
            <div className="mt-2 space-y-0.5" aria-label="Histogram counts">
              {(res.histogram || []).map((b: any, i: number) => (
                <p key={i} className="whitespace-nowrap overflow-hidden">
                  {fmt(b.from)}–{fmt(b.to)} | {'#'.repeat(Math.min(40, b.count))} {b.count}
                </p>
              ))}
            </div>
          </div>
        )}
        {r.procedure === 'ttest' && (
          <div className="mt-3">
            <p>DIFFERENCE ({res.groups?.[1]?.label} − {res.groups?.[0]?.label}) = {fmt(res.diff)}
              {res.pctDiffVsA != null ? ` · ${fmt(res.pctDiffVsA)}% VS ${res.groups?.[0]?.label}` : ''}</p>
            <p>WELCH t ({fmt(res.df)}) = {fmtU(res.t)} · p (TWO-SIDED) = {fmtU(res.p)} · SE DIFF {fmt(res.seDiff)}</p>
            <p>95% CI [{fmt(res.ci95?.[0])}, {fmt(res.ci95?.[1])}] · BOOTSTRAP 95% CI
              [{fmt(res.bootstrapCi95?.[0])}, {fmt(res.bootstrapCi95?.[1])}] ({res.bootstrapResamples} RESAMPLES, SEED {r.seed})</p>
          </div>
        )}
        {r.procedure === 'anova' && (
          <div className="mt-3">
            <p>GRAND MEAN {fmt(res.grandMean)} · SS BETWEEN {fmt(res.ssBetween)} · SS WITHIN {fmt(res.ssWithin)}</p>
            <p>F ({res.dfBetween}, {res.dfWithin}) = {fmtU(res.f)} · p = {fmtU(res.p)} · ETA² {fmtU(res.etaSquared)}</p>
          </div>
        )}
        {r.procedure === 'regression' && (
          <div className="mt-3">
            <p>{res.yKey} = {fmt(res.intercept)} + {fmt(res.slope)}·{res.xKey}</p>
            <p>r {fmtU(res.r)} · r² {fmtU(res.rSquared)} · RESIDUAL SD {fmt(res.residualSd)}</p>
            <p>SLOPE t ({res.df}) = {fmtU(res.t)} · p = {fmtU(res.p)} · SE SLOPE {fmt(res.seSlope)}</p>
          </div>
        )}
        <p className="mt-3 border-t border-dashed border-[color:var(--gb-ink-3)] pt-2 text-[12px]">
          METHOD {res.method}<br />{res.assumptions}
        </p>
        <p className="mt-2 text-center text-[12px] tracking-[0.2em]">END OF PROC {String(r.procedure).toUpperCase()}</p>
        {reproduced && (
          <div aria-label="Reproduced stamp"
            className="pointer-events-none absolute bottom-20 right-9 rotate-[-10deg] rounded border-4 px-3 py-1.5 text-center text-[15px] font-black tracking-widest"
            style={{ borderColor: OLIVE, color: OLIVE, opacity: 0.72 }}>
            REPRODUCED
            <span className="block text-[10px] font-bold tracking-normal">
              {fmtDate(last.at)} · SEED {r.seed} · HASH {String(r.inputHash).slice(0, 4)}…{String(r.inputHash).slice(-4)}
            </span>
          </div>
        )}
        {last && !last.reproduced && (
          <p className="mt-2 rounded border-2 border-[color:var(--gb-warn-line)] bg-[color:var(--gb-warn-bg)] px-3 py-2 font-sans text-[13px] font-bold">
            Latest re-run did not reproduce: {last.diff?.length || 0} field(s) changed
            (n {r.n} → {last.n}). Original sheet preserved above; diff in Reproduce.
          </p>
        )}
      </div>
    </div>
  );
}

export function GreenBar() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Tables');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [table, setTable] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [runId, setRunId] = useState('');
  const [proc, setProc] = useState({ procedure: 'ttest', valueKey: '', groupKey: '', groupA: '', groupB: '', xKey: '', yKey: '', seed: '42' });
  const [importForm, setImportForm] = useState({ table: '', csv: '' });
  const [trackForm, setTrackForm] = useState({ name: '', distinctId: '', key: '', value: '' });
  const [eventProc, setEventProc] = useState({ funnelSteps: '', funnelName: '', cohortEvent: '', returnEvent: '', includes: '', excludes: '', breakdownEvent: '', breakdownKey: '', rangeEvent: '', anchor: '' });
  const [eventResult, setEventResult] = useState('');
  const [dashForm, setDashForm] = useState({ name: '', kind: 'metric', eventName: '', propertyKey: '', steps: '' });
  const [dashDetail, setDashDetail] = useState<any>(null);
  const [alertForm, setAlertForm] = useState({ name: '', eventName: '', threshold: '', op: 'gt', window: '7' });
  const [localStatus, setLocalStatus] = useState<any>(null);
  const [localPath, setLocalPath] = useState('');
  const [localResult, setLocalResult] = useState('');
  const [platform, setPlatform] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const b = await run('greenbar-board');
      setBoard(b);
      if (!table && b.tables?.[0]) setTable(b.tables[0].name);
      if (!runId && b.runs?.[0]) setRunId(b.runs[0].id);
    } catch (e: any) { setLoadError(String(e.message || e)); }
    try { setLocalStatus(await run('local-status')); }
    catch {
      // One retry: status can race first paint/auth; unavailable is
      // stated plainly only after the retry also fails.
      await new Promise((r) => setTimeout(r, 1200));
      try { setLocalStatus(await run('local-status')); } catch { setLocalStatus(null); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);
  const dirty = Boolean(importForm.csv || importForm.table || trackForm.name
    || dashForm.name || alertForm.name || localPath);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = async (fn: () => Promise<any>, note?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note); else if (note) setNotice(note);
      if (r?.board) setBoard(r.board);
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  const selectedTable = board?.tables?.find((t: any) => t.name === table) || board?.tables?.[0] || null;
  const numericProps = (selectedTable?.properties || []).filter((p: any) => p.numericCount > 0);
  const groupProps = (selectedTable?.properties || []).filter((p: any) => p.textCount > 0);
  const currentRun = board?.runs?.find((r: any) => r.id === runId) || board?.runs?.[0] || null;

  useEffect(() => {
    if (!selectedTable) return;
    setProc((p) => ({
      ...p,
      valueKey: numericProps.some((x: any) => x.key === p.valueKey) ? p.valueKey : (numericProps[0]?.key || ''),
      xKey: numericProps.some((x: any) => x.key === p.xKey) ? p.xKey : (numericProps[0]?.key || ''),
      yKey: numericProps.some((x: any) => x.key === p.yKey) ? p.yKey : (numericProps[1]?.key || numericProps[0]?.key || ''),
      groupKey: groupProps.some((x: any) => x.key === p.groupKey) ? p.groupKey : (groupProps[0]?.key || ''),
    }));
    run('event-list', { name: selectedTable.name })
      .then((r) => setRows(r.events || [])).catch(() => setRows([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTable?.name, board?.counts?.totalEvents]);

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Loading the fanfold…'}</p>;

  const panel = 'self-start w-full rounded-2xl border border-[color:var(--gb-line)] bg-[color:var(--gb-card)] p-4 shadow-[0_2px_0_var(--gb-shadow)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:var(--gb-line-2)] bg-[color:var(--gb-field)] px-3 py-2 text-sm text-[color:var(--gb-ink)] placeholder:text-[color:color-mix(in_srgb,var(--gb-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-[color:var(--gb-on-olive)] disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--gb-olive)_50%,transparent)] px-4 py-2 text-sm font-extrabold text-[color:var(--gb-ink)] disabled:opacity-50';
  const download = async (input: Record<string, unknown>) => {
    const r = await act(() => run('greenbar-export', input));
    if (!r?.content) return;
    const url = URL.createObjectURL(new Blob([r.content], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'greenbar-report.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const rerun = async (id: string) => {
    const r = await act(() => run('greenbar-rerun', { runId: id }));
    if (r) { setRunId(id); setTab('Results'); }
  };

  return (
    <section aria-label="Analytics The Green-Bar" className="gb-root rounded-[24px] bg-[color:var(--gb-bg)] p-3 text-[color:var(--gb-ink)] sm:p-5 [&_h3]:font-serif"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--gb-tint) 0 26px, transparent 26px 52px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Green-Bar rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors ${tab === t ? 'text-[color:var(--gb-on-olive)]' : 'text-[color:var(--gb-ink)] opacity-75 hover:opacity-100'}`}>
              {/* An olive bar feeds through to the chosen room. */}
              {tab === t && (
                <motion.span layoutId="gb-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--gb-olive)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.counts.totalEvents} rows · {board.counts.tables} tables · {board.counts.runs} runs
          {board.counts.firingAlerts ? ` · ${board.counts.firingAlerts} alert(s) firing` : ''}
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:var(--gb-line)] bg-[color:var(--gb-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border-2 border-[color:color-mix(in_srgb,var(--gb-olive)_60%,transparent)] bg-[color:var(--gb-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}
      {!board.viewer.signedIn && (
        <p className="mt-3 rounded-xl border-2 px-4 py-2.5 text-sm font-extrabold" style={{ borderColor: OLIVE }}>
          Sign in to see your tracked-event tables and runs. Nothing is shown to signed-out visitors.
        </p>
      )}
      <p className="mt-3 rounded-xl bg-[color:var(--gb-bar)] px-4 py-2.5 text-[13px] font-semibold">
        Aggregates print on the sheet. Tables here are your tracked events in your Concord account;
        a bound Concord Local folder is separate — there raw rows never leave your computer and only
        aggregates return. {localStatus
          ? (localStatus.bound ? 'Local folder: bound.' : 'Local folder: not bound yet (Settings → Local files).')
          : 'Local folder status unavailable.'}
      </p>

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Tables' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[340px_1fr]">
          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Tables ({board.tables.length})</h3>
              {board.tables.length === 0 && <p className="mt-2 text-sm opacity-75">
                No tables yet. Import a CSV or track an event — rows become a table named by the event.</p>}
              {board.tables.map((t: any) => (
                <button key={t.name} type="button" onClick={() => setTable(t.name)}
                  className="mt-2 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[13.5px]"
                  style={selectedTable?.name === t.name
                    ? { backgroundColor: 'var(--gb-bar)', outline: `2px solid ${OLIVE}` }
                    : { backgroundColor: 'var(--gb-tint)' }}>
                  <strong className="font-mono">{t.name}</strong>
                  <span className="opacity-75">{t.rows} rows · {t.distinctUsers} ids</span>
                </button>
              ))}
              <p className="mt-2 text-[12px] opacity-65">Row counts sum to {board.counts.totalEvents} tracked events.</p>
            </div>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(() => run('greenbar-import', importForm));
              if (r?.added) { setTable(importForm.table); setImportForm({ table: '', csv: '' }); }
            }}>
              <h3 className="text-[18px] font-black">Import CSV table</h3>
              <p className="mt-1 text-[12.5px] opacity-70">Header row + data rows (at most 20 property columns). Plain decimal cells stay numeric —
                codes like 00123 stay text. An id/distinctId column names the row id; a when/timestamp
                column (either case, real ISO dates) sets row times, otherwise rows are stamped at import time. Same file twice adds nothing.</p>
              <input aria-label="Import table name" required className={`${input} mt-2`} value={importForm.table}
                onChange={(e) => setImportForm({ ...importForm, table: e.target.value })} placeholder="Table name, e.g. sales_q3" />
              <textarea aria-label="CSV rows" required className={`${input} mt-2 min-h-28 font-mono text-[12.5px]`} value={importForm.csv}
                onChange={(e) => setImportForm({ ...importForm, csv: e.target.value })}
                placeholder={'distinctId,group,value\nr1,A,10\nr2,B,20'} />
              <label className="mt-2 inline-flex cursor-pointer items-center text-[13px] font-bold underline">
                Or choose a CSV file
                <input type="file" accept=".csv,text/csv" aria-label="Choose a CSV file" className="sr-only"
                  onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const csv = await f.text(); setImportForm((cur) => ({ ...cur, csv, table: cur.table || f.name.replace(/\.csv$/i, '').replace(/[^a-z0-9_]+/gi, '_').toLowerCase() })); }} />
              </label>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: OLIVE }}>
                Import rows
              </button>
            </form>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const numeric = Number(trackForm.value);
              const r = await act(async () => {
                const res = await run('event-track', {
                  name: trackForm.name, distinctId: trackForm.distinctId || 'anon',
                  properties: trackForm.key ? { [trackForm.key]: Number.isFinite(numeric) && trackForm.value.trim() !== '' ? numeric : trackForm.value } : {},
                });
                const b = await run('greenbar-board');
                return { ...res, board: b, note: `Tracked one ${trackForm.name} row.` };
              });
              if (r) setTable(trackForm.name);
            }}>
              <h3 className="text-[18px] font-black">Track one event</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Event name" required className={input} value={trackForm.name}
                  onChange={(e) => setTrackForm({ ...trackForm, name: e.target.value })} placeholder="Event / table name" />
                <input aria-label="Distinct id" className={input} value={trackForm.distinctId}
                  onChange={(e) => setTrackForm({ ...trackForm, distinctId: e.target.value })} placeholder="Distinct id" />
                <input aria-label="Property key" className={input} value={trackForm.key}
                  onChange={(e) => setTrackForm({ ...trackForm, key: e.target.value })} placeholder="Property key" />
                <input aria-label="Property value" className={input} value={trackForm.value}
                  onChange={(e) => setTrackForm({ ...trackForm, value: e.target.value })} placeholder="Value (number stays numeric)" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-3`}>Track event</button>
            </form>
          </div>
          <div className={panel}>
            {selectedTable ? (
              <>
                <h3 className="font-mono text-[18px] font-black">{selectedTable.name}</h3>
                <p className="text-[13px] opacity-75">{selectedTable.rows} rows · {selectedTable.distinctUsers} distinct ids
                  {' '}· {fmtDate(selectedTable.firstAt)} → {fmtDate(selectedTable.lastAt)}</p>
                <table className="mt-3 w-full text-left text-[13px]">
                  <thead><tr className="border-b border-[color:var(--gb-line)]">
                    <th className="py-1 pr-2">Property</th><th className="py-1 pr-2">Numeric</th>
                    <th className="py-1 pr-2">Text</th><th className="py-1 pr-2">Missing</th><th className="py-1">Top values</th>
                  </tr></thead>
                  <tbody>{selectedTable.properties.map((p: any) => (
                    <tr key={p.key} className="border-b border-[color:var(--gb-bar)]">
                      <td className="py-1.5 pr-2 font-mono font-bold">{p.key}</td>
                      <td className="py-1.5 pr-2">{p.numericCount}</td><td className="py-1.5 pr-2">{p.textCount}</td>
                      <td className="py-1.5 pr-2">{p.missing}</td>
                      <td className="py-1.5">{p.topValues.map((v: any) => `${v.value} (${v.count})`).join(' · ')}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {selectedTable.properties.length === 0 && <p className="mt-2 text-sm opacity-75">Rows carry no properties yet — procedures need a numeric property.</p>}
                <h4 className="mt-4 font-extrabold">Recent rows (your account only)</h4>
                {rows.slice(0, 12).map((e: any) => (
                  <p key={e.id} className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--gb-bg)] px-3 py-2 font-mono text-[12.5px]">
                    <span>{fmtDate(e.at)} · {e.distinctId} · {JSON.stringify(e.properties)}</span>
                    {confirmKey === `event:${e.id}` ? (
                      <span role="alertdialog" aria-label="Delete this row from your event log?" className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                        Delete this row from your event log?
                        <button type="button" disabled={busy} className="font-extrabold underline"
                          onClick={() => { setConfirmKey(''); void act(async () => {
                        const res = await run('event-delete', { id: e.id });
                        return { ...res, board: await run('greenbar-board'), note: 'Row deleted from your event log.' };
                      }); }}>Delete row</button>
                        <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                      </span>
                    ) : (
                      <button type="button" disabled={busy} className="ml-auto font-sans font-extrabold underline" onClick={() => setConfirmKey(`event:${e.id}`)}>Delete row</button>
                    )}
                  </p>
                ))}
                <button type="button" className={`${primary} mt-4`} style={{ backgroundColor: OLIVE }}
                  onClick={() => setTab('Procedures')}>Choose a procedure →</button>
              </>
            ) : <p className="text-sm opacity-75">No table selected.</p>}
          </div>
        </div>
      )}

      {tab === 'Procedures' && (
        <div className="mt-4 space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-[340px_1fr]">
            <div className={panel} role="radiogroup" aria-label="Procedure">
              <h3 className="text-[18px] font-black">Procedure</h3>
              {PROCEDURES.map(([id, label, hint]) => (
                <button key={id} type="button" role="radio" aria-checked={proc.procedure === id}
                  onClick={() => setProc({ ...proc, procedure: id })}
                  className="mt-2 block w-full rounded-xl px-3 py-2.5 text-left"
                  style={proc.procedure === id
                    ? { backgroundColor: 'var(--gb-bar)', outline: `2px solid ${OLIVE}` }
                    : { backgroundColor: 'var(--gb-tint)' }}>
                  <strong>{label}</strong><span className="block text-[12.5px] opacity-75">{hint}</span>
                </button>
              ))}
              <p className="mt-3 text-[12.5px] opacity-70">
                Seed drives the t-test bootstrap; deterministic procedures record it so a re-run
                is the same computation. Assumptions are stated on the sheet, not claimed checked.
              </p>
            </div>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!/^\d+$/.test(proc.seed.trim()) || Number(proc.seed) < 1 || Number(proc.seed) > 4294967295) {
                setError('Seed must be a whole number from 1 to 4294967295 — the seed on the sheet is the seed that runs.');
                return;
              }
              const r = await act(() => run('greenbar-run', {
                table: selectedTable?.name, procedure: proc.procedure,
                valueKey: proc.valueKey, groupKey: proc.groupKey,
                groupA: proc.groupA || undefined, groupB: proc.groupB || undefined,
                xKey: proc.xKey, yKey: proc.yKey, seed: parseInt(proc.seed, 10),
              }));
              if (r?.run) { setRunId(r.run.id); setTab('Results'); }
            }}>
              <h3 className="text-[18px] font-black">Run on {selectedTable?.name || '—'}</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-[12.5px] font-bold">Table
                  <select aria-label="Table" className={input} value={selectedTable?.name || ''}
                    onChange={(e) => setTable(e.target.value)}>
                    {board.tables.map((t: any) => <option key={t.name} value={t.name}>{t.name} ({t.rows})</option>)}
                  </select></label>
                <label className="text-[12.5px] font-bold">Seed
                  <input aria-label="Seed" inputMode="numeric" className={input} value={proc.seed}
                    onChange={(e) => setProc({ ...proc, seed: e.target.value })} /></label>
                {(proc.procedure === 'describe' || proc.procedure === 'ttest' || proc.procedure === 'anova') && (
                  <label className="text-[12.5px] font-bold">Value property
                    <select aria-label="Value property" className={input} value={proc.valueKey}
                      onChange={(e) => setProc({ ...proc, valueKey: e.target.value })}>
                      {numericProps.map((p: any) => <option key={p.key} value={p.key}>{p.key} ({p.numericCount} numeric)</option>)}
                    </select></label>
                )}
                {(proc.procedure === 'ttest' || proc.procedure === 'anova') && (
                  <label className="text-[12.5px] font-bold">Group property
                    <select aria-label="Group property" className={input} value={proc.groupKey}
                      onChange={(e) => setProc({ ...proc, groupKey: e.target.value })}>
                      {groupProps.map((p: any) => <option key={p.key} value={p.key}>{p.key}</option>)}
                    </select></label>
                )}
                {proc.procedure === 'ttest' && (
                  <>
                    <label className="text-[12.5px] font-bold">Group A (blank = auto if 2 groups)
                      <input aria-label="Group A" className={input} value={proc.groupA} list="greenbar-groups"
                        onChange={(e) => setProc({ ...proc, groupA: e.target.value })} /></label>
                    <label className="text-[12.5px] font-bold">Group B
                      <input aria-label="Group B" className={input} value={proc.groupB} list="greenbar-groups"
                        onChange={(e) => setProc({ ...proc, groupB: e.target.value })} /></label>
                    <datalist id="greenbar-groups">
                      {(groupProps.find((p: any) => p.key === proc.groupKey)?.topValues || [])
                        .map((v: any) => <option key={v.value} value={v.value} />)}
                    </datalist>
                  </>
                )}
                {proc.procedure === 'regression' && (
                  <>
                    <label className="text-[12.5px] font-bold">X property
                      <select aria-label="X property" className={input} value={proc.xKey}
                        onChange={(e) => setProc({ ...proc, xKey: e.target.value })}>
                        {numericProps.map((p: any) => <option key={p.key} value={p.key}>{p.key}</option>)}
                      </select></label>
                    <label className="text-[12.5px] font-bold">Y property
                      <select aria-label="Y property" className={input} value={proc.yKey}
                        onChange={(e) => setProc({ ...proc, yKey: e.target.value })}>
                        {numericProps.map((p: any) => <option key={p.key} value={p.key}>{p.key}</option>)}
                      </select></label>
                  </>
                )}
              </div>
              {numericProps.length === 0 && <p className="mt-2 text-sm font-bold">
                This table has no numeric property yet — import CSV with a numeric column or track one.</p>}
              <button type="submit" disabled={busy || !selectedTable} className={`${primary} mt-3 w-full`} style={{ backgroundColor: OLIVE }}>
                Run procedure
              </button>
              <p className="mt-1.5 text-center text-[12.5px] opacity-70">
                Missing/non-numeric rows are excluded and counted on the sheet — never zero-filled.
              </p>
            </form>
          </div>

          <div className={panel}>
            <h3 className="text-[18px] font-black">Event procedures</h3>
            <p className="text-[12.5px] opacity-70">Funnels, retention, cohorts, breakdowns, paths and range
              comparisons over the same tracked-event log. Counts only — member id lists are not printed.</p>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <form onSubmit={async (e) => { e.preventDefault();
                const steps = eventProc.funnelSteps.split(',').map((x) => x.trim()).filter(Boolean);
                const r = await act(() => run('funnel-build', { steps }));
                if (r) setEventResult(`Funnel: ${r.steps.map((s: any) => `${s.event} ${s.count} (${s.conversionFromStart == null ? 'undefined — no starters' : `${s.conversionFromStart}%`})`).join(' → ')} · overall ${r.overallConversion == null ? 'undefined from a zero base' : `${r.overallConversion}%`} of ${r.totalStarters} starters.`);
              }}>
                <label className="text-[12.5px] font-bold">Funnel steps (comma separated)
                  <input aria-label="Funnel steps" className={input} value={eventProc.funnelSteps}
                    onChange={(e) => setEventProc({ ...eventProc, funnelSteps: e.target.value })} placeholder="signup, purchase" /></label>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={ghost}>Build funnel</button>
                  <button type="button" disabled={busy} className={ghost} onClick={async () => {
                    const steps = eventProc.funnelSteps.split(',').map((x) => x.trim()).filter(Boolean);
                    const r = await act(async () => ({ ...(await run('funnel-save', { name: eventProc.funnelName || steps.join(' → '), steps })),
                      board: await run('greenbar-board'), note: 'Funnel saved to Reports.' }));
                    if (r) setTab('Reports');
                  }}>Save funnel</button>
                </div>
                <input aria-label="Funnel name" className={`${input} mt-2`} value={eventProc.funnelName}
                  onChange={(e) => setEventProc({ ...eventProc, funnelName: e.target.value })} placeholder="Saved funnel name" />
              </form>
              <form onSubmit={async (e) => { e.preventDefault();
                const r = await act(() => run('retention-report', { cohortEvent: eventProc.cohortEvent, returnEvent: eventProc.returnEvent || undefined }));
                if (r) setEventResult(`Retention ${r.cohortEvent} → ${r.returnEvent}: cohort ${r.cohortSize}; ` +
                  r.retention.map((d: any) => `day ${d.day} ${d.retained} (${d.pct == null ? 'undefined — empty cohort' : `${d.pct}%`})`).join(' · '));
              }}>
                <label className="text-[12.5px] font-bold">Cohort event
                  <input aria-label="Cohort event" className={input} value={eventProc.cohortEvent}
                    onChange={(e) => setEventProc({ ...eventProc, cohortEvent: e.target.value })} /></label>
                <label className="mt-2 block text-[12.5px] font-bold">Return event (blank = same)
                  <input aria-label="Return event" className={input} value={eventProc.returnEvent}
                    onChange={(e) => setEventProc({ ...eventProc, returnEvent: e.target.value })} /></label>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Retention report</button>
              </form>
              <form onSubmit={async (e) => { e.preventDefault();
                const includes = eventProc.includes.split(',').map((x) => x.trim()).filter(Boolean);
                const excludes = eventProc.excludes.split(',').map((x) => x.trim()).filter(Boolean);
                const r = await act(() => run('cohort-build', { includes, excludes }));
                if (r) setEventResult(`Cohort did [${includes.join(', ')}]${excludes.length ? ` and not [${excludes.join(', ')}]` : ''}: ${r.size} of ${r.totalUsers} ids (${r.pct == null ? 'percent undefined — no ids yet' : `${r.pct}%`}). Counts only — no id list.`);
              }}>
                <label className="text-[12.5px] font-bold">Cohort includes
                  <input aria-label="Cohort includes" className={input} value={eventProc.includes}
                    onChange={(e) => setEventProc({ ...eventProc, includes: e.target.value })} placeholder="signup, purchase" /></label>
                <label className="mt-2 block text-[12.5px] font-bold">Cohort excludes
                  <input aria-label="Cohort excludes" className={input} value={eventProc.excludes}
                    onChange={(e) => setEventProc({ ...eventProc, excludes: e.target.value })} placeholder="refund" /></label>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={ghost}>Build cohort</button>
                  <button type="button" disabled={busy} className={ghost} onClick={async () => {
                    const includes = eventProc.includes.split(',').map((x) => x.trim()).filter(Boolean);
                    const excludes = eventProc.excludes.split(',').map((x) => x.trim()).filter(Boolean);
                    await act(async () => ({ ...(await run('cohort-save', { name: includes.join(' + ') || 'cohort', includes, excludes })),
                      board: await run('greenbar-board'), note: 'Cohort saved to Reports.' }));
                  }}>Save cohort</button>
                </div>
              </form>
              <form onSubmit={async (e) => { e.preventDefault();
                const r = await act(() => run('breakdown', { eventName: eventProc.breakdownEvent, dimensions: [eventProc.breakdownKey] }));
                if (r) setEventResult(`Breakdown ${r.eventName} by ${eventProc.breakdownKey}: ` +
                  r.rows.map((x: any) => `${(x.dimensions || []).join('/')} ${x.value} (${r.total ? `${Math.round((x.value / r.total) * 1000) / 10}%` : 'undefined — zero total'})`).join(' · ') + ` · total ${r.total}.`);
              }}>
                <label className="text-[12.5px] font-bold">Breakdown event
                  <input aria-label="Breakdown event" className={input} value={eventProc.breakdownEvent}
                    onChange={(e) => setEventProc({ ...eventProc, breakdownEvent: e.target.value })} /></label>
                <label className="mt-2 block text-[12.5px] font-bold">Breakdown property
                  <input aria-label="Breakdown property" className={input} value={eventProc.breakdownKey}
                    onChange={(e) => setEventProc({ ...eventProc, breakdownKey: e.target.value })} /></label>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Breakdown</button>
              </form>
              <form onSubmit={async (e) => { e.preventDefault();
                const today = new Date(); const iso = (d: Date) => d.toISOString().slice(0, 10);
                const curFrom = new Date(today.getTime() - 6 * 864e5);
                const prevTo = new Date(today.getTime() - 7 * 864e5);
                const prevFrom = new Date(today.getTime() - 13 * 864e5);
                const r = await act(() => run('range-compare', { eventName: eventProc.rangeEvent || undefined,
                  current: { from: iso(curFrom), to: iso(today) }, previous: { from: iso(prevFrom), to: iso(prevTo) } }));
                if (r) setEventResult(`Range compare ${r.eventName}: last 7 days ${r.current.value} vs prior 7 days ${r.previous.value} · delta ${r.delta} (${r.pctChange == null ? 'percent change undefined from a zero base' : `${r.pctChange}%`}, ${r.direction}).`);
              }}>
                <label className="text-[12.5px] font-bold">Range event (blank = all)
                  <input aria-label="Range event" className={input} value={eventProc.rangeEvent}
                    onChange={(e) => setEventProc({ ...eventProc, rangeEvent: e.target.value })} /></label>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Compare last 7d vs prior 7d</button>
              </form>
              <form onSubmit={async (e) => { e.preventDefault();
                const r = await act(() => run('path-analysis', { anchorEvent: eventProc.anchor || undefined, maxSteps: 5 }));
                if (r) setEventResult(r.message ? `Paths: ${r.message}.`
                  : `Paths: ${r.journeys} journeys, ${r.nodes.length} step nodes, top links ` +
                    r.links.slice(0, 5).map((l: any) => `${String(l.source).replace(/^\d+:/, '')}→${String(l.target).replace(/^\d+:/, '')} ${l.value}`).join(' · ') + '.');
              }}>
                <label className="text-[12.5px] font-bold">Path anchor event (blank = start)
                  <input aria-label="Path anchor" className={input} value={eventProc.anchor}
                    onChange={(e) => setEventProc({ ...eventProc, anchor: e.target.value })} /></label>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Path analysis</button>
              </form>
            </div>
            {eventResult && <p role="status" className="mt-3 rounded-xl bg-[color:var(--gb-bg)] px-4 py-3 font-mono text-[13px]">{eventResult}</p>}
          </div>
        </div>
      )}

      {tab === 'Results' && (
        <div className="mt-4 grid items-start gap-4 xl:grid-cols-[1fr_340px]">
          <Sheet run={currentRun} />
          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Plain-language summary</h3>
              {currentRun ? (
                <>
                  <p className="mt-2 text-[16px] font-semibold leading-relaxed">{currentRun.summary}</p>
                  {currentRun.result?.p != null && (
                    <p className="mt-2 text-[13.5px] opacity-80">
                      {currentRun.result.p < 0.05
                        ? `p = ${fmt(currentRun.result.p)}: under a no-difference model, a gap this large would be uncommon. That is evidence about the model, not proof of cause.`
                        : `p = ${fmt(currentRun.result.p)}: not clear evidence of a difference at the 0.05 level. Absence of evidence is not evidence of no effect.`}
                    </p>
                  )}
                  <p className="mt-2 text-[13px] opacity-75">
                    n={currentRun.n} used · {currentRun.excluded} excluded of {currentRun.tableRows} rows ·
                    seed {currentRun.seed} · hash {String(currentRun.inputHash).slice(0, 12)}…
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={primary} style={{ backgroundColor: OLIVE }}
                      onClick={() => void rerun(currentRun.id)}>Re-run to reproduce</button>
                    <button type="button" disabled={busy} className={ghost}
                      onClick={() => void download({ runId: currentRun.id })}>Export report JSON</button>
                    <button type="button" disabled={busy} className={ghost}
                      onClick={() => void act(() => run('greenbar-calendar', { runId: currentRun.id }))}>
                      Schedule re-run in Calendar</button>
                  </div>
                  <p className="mt-2 text-[12px] opacity-65">Same table + procedure + seed = same numbers.
                    If rows changed, the re-run prints the diff instead of stamping.</p>
                </>
              ) : <p className="mt-2 text-sm opacity-75">Run a procedure first.</p>}
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Runs ({board.runs.length})</h3>
              {board.runs.map((r: any) => (
                <button key={r.id} type="button" onClick={() => setRunId(r.id)}
                  className="mt-2 block w-full rounded-xl px-3 py-2.5 text-left text-[13px]"
                  style={currentRun?.id === r.id
                    ? { backgroundColor: 'var(--gb-bar)', outline: `2px solid ${OLIVE}` }
                    : { backgroundColor: 'var(--gb-tint)' }}>
                  <strong className="font-mono">{r.procedure} · {r.table}</strong>
                  <span className="block opacity-75">{fmtDate(r.at)} · n={r.n} · seed {r.seed}
                    {r.reproducedCount ? ` · reproduced ×${r.reproducedCount}` : ''}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'Reports' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const config: Record<string, unknown> = {};
              if (dashForm.eventName) config.eventName = dashForm.eventName;
              if (dashForm.propertyKey) config.propertyKey = dashForm.propertyKey;
              if (dashForm.steps) config.steps = dashForm.steps.split(',').map((x) => x.trim()).filter(Boolean);
              const r = await act(async () => ({ ...(await run('dashboard-save', {
                name: dashForm.name,
                widgets: [{ kind: dashForm.kind, title: `${dashForm.kind} ${dashForm.eventName || ''}`.trim(), config }],
              })), board: await run('greenbar-board'), note: 'Dashboard saved.' }));
              if (r) setDashForm({ ...dashForm, name: '' });
            }}>
              <h3 className="text-[18px] font-black">Saved dashboards ({board.dashboards.length})</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Dashboard name" required className={input} value={dashForm.name}
                  onChange={(e) => setDashForm({ ...dashForm, name: e.target.value })} placeholder="Dashboard name" />
                <select aria-label="Widget kind" className={input} value={dashForm.kind}
                  onChange={(e) => setDashForm({ ...dashForm, kind: e.target.value })}>
                  {['metric', 'trend', 'topEvents', 'segment', 'funnel', 'retention'].map((k) =>
                    <option key={k} value={k}>{k}</option>)}
                </select>
                <input aria-label="Widget event" className={input} value={dashForm.eventName}
                  onChange={(e) => setDashForm({ ...dashForm, eventName: e.target.value })} placeholder="Event name" />
                <input aria-label="Widget property" className={input} value={dashForm.propertyKey}
                  onChange={(e) => setDashForm({ ...dashForm, propertyKey: e.target.value })} placeholder="Property (segment)" />
                <input aria-label="Widget steps" className={`${input} col-span-2`} value={dashForm.steps}
                  onChange={(e) => setDashForm({ ...dashForm, steps: e.target.value })} placeholder="Funnel steps, comma separated" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: OLIVE }}>
                Save dashboard</button>
              {board.dashboards.map((d: any) => (
                <p key={d.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 text-[13.5px]">
                  <strong>{d.name}</strong><span className="opacity-70">{d.widgetCount} widget(s) · {fmtDate(d.updatedAt)}</span>
                  <button type="button" className="ml-auto font-extrabold underline" onClick={async () => {
                    const r = await act(() => run('dashboard-get', { id: d.id }));
                    if (r?.dashboard) setDashDetail(r.dashboard);
                  }}>Open</button>
                  {confirmKey === `dashboard:${d.id}` ? (
                    <span role="alertdialog" aria-label="Delete this dashboard? Event rows stay." className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                      Delete this dashboard? Event rows stay.
                      <button type="button" disabled={busy} className="font-extrabold underline"
                        onClick={() => { setConfirmKey(''); void act(async () => ({
                    ...(await run('dashboard-delete', { id: d.id })), board: await run('greenbar-board'),
                    note: 'Dashboard deleted. Event rows untouched.' })); }}>Delete</button>
                      <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                    </span>
                  ) : (
                    <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey(`dashboard:${d.id}`)}>Delete</button>
                  )}
                </p>
              ))}
              {dashDetail && (
                <div className="mt-3 rounded-xl border border-[color:var(--gb-line)] p-3 font-mono text-[12.5px]">
                  <p className="font-bold">{dashDetail.name}</p>
                  {dashDetail.widgets.map((w: any) => (
                    <p key={w.id} className="mt-1">{w.title} ({w.kind}): {JSON.stringify(w.data).slice(0, 300)}</p>
                  ))}
                </div>
              )}
            </form>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Saved funnels &amp; cohorts</h3>
              {board.funnels.length === 0 && board.cohorts.length === 0 &&
                <p className="mt-2 text-sm opacity-75">None saved yet — build one in Procedures.</p>}
              {board.funnels.map((f: any) => (
                <p key={f.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 text-[13.5px]">
                  <strong>{f.name}</strong>
                  <span className="opacity-75">{f.result.steps.map((s: any) => `${s.event} ${s.count}`).join(' → ')}
                    {' '}· overall {f.result.overallConversion == null ? 'undefined (no starters)' : `${f.result.overallConversion}%`}</span>
                  {confirmKey === `funnel:${f.id}` ? (
                    <span role="alertdialog" aria-label="Delete this funnel?" className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                      Delete this funnel?
                      <button type="button" disabled={busy} className="font-extrabold underline"
                        onClick={() => { setConfirmKey(''); void act(async () => ({
                    ...(await run('funnel-delete', { id: f.id })), board: await run('greenbar-board'), note: 'Funnel deleted.' })); }}>Delete</button>
                      <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                    </span>
                  ) : (
                    <button type="button" className="ml-auto font-extrabold underline" onClick={() => setConfirmKey(`funnel:${f.id}`)}>Delete</button>
                  )}
                </p>
              ))}
              {board.cohorts.map((c: any) => (
                <p key={c.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 text-[13.5px]">
                  <strong>{c.name}</strong>
                  <span className="opacity-75">{c.result.size} of {c.result.totalUsers} ids ({c.result.pct}%)</span>
                  {confirmKey === `cohort:${c.id}` ? (
                    <span role="alertdialog" aria-label="Delete this cohort?" className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                      Delete this cohort?
                      <button type="button" disabled={busy} className="font-extrabold underline"
                        onClick={() => { setConfirmKey(''); void act(async () => ({
                    ...(await run('cohort-delete', { id: c.id })), board: await run('greenbar-board'), note: 'Cohort deleted.' })); }}>Delete</button>
                      <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                    </span>
                  ) : (
                    <button type="button" className="ml-auto font-extrabold underline" onClick={() => setConfirmKey(`cohort:${c.id}`)}>Delete</button>
                  )}
                </p>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!/^-?\d+(\.\d+)?$/.test(alertForm.threshold.trim())
                || !/^\d+$/.test(alertForm.window.trim())
                || Number(alertForm.window) < 1 || Number(alertForm.window) > 90) {
                setError('Alert threshold must be a number and window a whole number of days, 1–90 — neither is guessed.');
                return;
              }
              const r = await act(async () => ({ ...(await run('alert-save', {
                name: alertForm.name, eventName: alertForm.eventName || undefined,
                threshold: parseFloat(alertForm.threshold), op: alertForm.op,
                window: parseInt(alertForm.window, 10), kind: 'threshold', metric: 'count',
              })), board: await run('greenbar-board'), note: 'Alert saved. It evaluates here — nothing is pushed to your phone.' }));
              if (r) setAlertForm({ ...alertForm, name: '' });
            }}>
              <h3 className="text-[18px] font-black">Alerts ({board.alerts.length})</h3>
              <p className="text-[12.5px] opacity-70">Threshold over a rolling window, evaluated when you open
                this room. No push, email, or message is sent by an alert.</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Alert name" required className={input} value={alertForm.name}
                  onChange={(e) => setAlertForm({ ...alertForm, name: e.target.value })} placeholder="Alert name" />
                <input aria-label="Alert event" className={input} value={alertForm.eventName}
                  onChange={(e) => setAlertForm({ ...alertForm, eventName: e.target.value })} placeholder="Event (blank = all)" />
                <input aria-label="Alert threshold" required inputMode="numeric" className={input} value={alertForm.threshold}
                  onChange={(e) => setAlertForm({ ...alertForm, threshold: e.target.value })} placeholder="Threshold count" />
                <select aria-label="Alert operator" className={input} value={alertForm.op}
                  onChange={(e) => setAlertForm({ ...alertForm, op: e.target.value })}>
                  <option value="gt">fires above</option><option value="lt">fires below</option>
                </select>
                <input aria-label="Alert window days" inputMode="numeric" className={input} value={alertForm.window}
                  onChange={(e) => setAlertForm({ ...alertForm, window: e.target.value })} placeholder="Window days" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-3`}>Save alert</button>
              {board.alerts.map((a: any) => (
                <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 text-[13.5px]">
                  <strong>{a.name}</strong>
                  <span className="opacity-75">{a.detail} · {a.firing ? 'FIRING' : 'ok'}</span>
                  <button type="button" className="ml-auto font-extrabold underline" onClick={async () => {
                    const r = await act(() => run('alert-evaluate', { id: a.id }));
                    if (r?.alert) setNotice(`${r.alert.name}: ${r.alert.detail} — ${r.alert.firing ? 'firing' : 'ok'}. Nothing was sent.`);
                  }}>Evaluate</button>
                  {confirmKey === `alert:${a.id}` ? (
                    <span role="alertdialog" aria-label="Delete this alert?" className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                      Delete this alert?
                      <button type="button" disabled={busy} className="font-extrabold underline"
                        onClick={() => { setConfirmKey(''); void act(async () => ({
                    ...(await run('alert-delete', { id: a.id })), board: await run('greenbar-board'), note: 'Alert deleted.' })); }}>Delete</button>
                      <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                    </span>
                  ) : (
                    <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey(`alert:${a.id}`)}>Delete</button>
                  )}
                </p>
              ))}
            </form>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Report export &amp; platform counts</h3>
              <p className="text-[13px] opacity-75">Export carries aggregates, parameters, seed and hash —
                raw rows, raw property values, distinct ids as data and raw group labels never travel
                (groups print as Group 1/Group 2, including in history diffs). Table names and property
                keys you chose travel verbatim — rename any that contain an id before sharing.
                No import: a report cannot fabricate a run.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={primary} style={{ backgroundColor: OLIVE }}
                  onClick={() => void download({})}>Export all runs JSON</button>
                <button type="button" disabled={busy} className={ghost} onClick={async () => {
                  const r = await act(() => run('global-summary'));
                  if (r) setPlatform(r);
                }}>Load platform counts</button>
              </div>
              {platform && (
                <p className="mt-3 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 font-mono text-[12.5px]">
                  PLATFORM-WIDE (not your tables): {platform.totalWorlds} worlds · {platform.totalBuildings} buildings
                  {' '}· {platform.totalEvents} world events · {platform.totalDtus} DTUs ({platform.publicDtus} public)
                  {' '}· {platform.activeUsers} active visitors · {platform.totalCitations} citations.
                  Revenue/active figures are not claimed here.
                </p>
              )}
              <p className="mt-3 text-[12.5px] opacity-70">
                Reading Room report and Marketplace price-0 share are link-only, not counted —
                use the export file. Concord Local folder data stays on your device (Reproduce room).
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'Explore' && <AnalyticsTools />}
      {tab === 'Reproduce' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Run log ({board.runs.length})</h3>
            <p className="text-[12.5px] opacity-70">Same table + procedure + seed = same numbers.
              A changed table prints both sheets&apos; diff; the original is never overwritten.</p>
            {board.runs.length === 0 && <p className="mt-2 text-sm opacity-75">No runs yet.</p>}
            {board.runs.map((r: any) => {
              const last = (r.history || [])[r.history.length - 1];
              return (
                <div key={r.id} className="mt-2 rounded-xl bg-[color:var(--gb-bg)] px-3 py-2.5 text-[13px]">
                  <p><strong className="font-mono">{r.procedure} · {r.table}</strong>
                    <span className="opacity-75"> · {fmtDate(r.at)} · n={r.n} · excluded {r.excluded}
                      {' '}· seed {r.seed} · hash {String(r.inputHash).slice(0, 8)}…</span></p>
                  <p className="mt-0.5 opacity-85">{r.summary}</p>
                  {last && (last.reproduced
                    ? <p className="mt-1 font-extrabold" style={{ color: OLIVE }}>
                        REPRODUCED {fmtDate(last.at)} — identical numbers (×{r.reproducedCount}).</p>
                    : <div className="mt-1">
                        <p className="font-extrabold">Not reproduced {fmtDate(last.at)} — what changed:</p>
                        <ul className="mt-1 list-disc pl-5 font-mono text-[12px]">
                          {(last.diff || []).slice(0, 12).map((d: any, i: number) => (
                            <li key={i}>{d.field}: {String(fmt(d.before)).slice(0, 24)} → {String(fmt(d.after)).slice(0, 24)}</li>
                          ))}
                        </ul>
                      </div>)}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghost}
                      aria-label={`Re-run ${r.procedure} on ${r.table} to reproduce`}
                      onClick={() => void rerun(r.id)}>Re-run to reproduce</button>
                    <button type="button" disabled={busy} className={ghost}
                      aria-label={`View ${r.procedure} sheet for ${r.table}`}
                      onClick={() => { setRunId(r.id); setTab('Results'); }}>View sheet</button>
                    {confirmKey === `run:${r.id}` ? (
                      <span role="alertdialog" aria-label="Delete this run and its sheet?" className="ml-auto flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
                        Delete this run and its sheet?
                        <button type="button" disabled={busy} className={ghost}
                          onClick={() => { setConfirmKey(''); void act(() => run('greenbar-delete-run', { runId: r.id })); }}>Delete run</button>
                        <button type="button" className="font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                      </span>
                    ) : (
                      <button type="button" disabled={busy} className={ghost}
                        aria-label={`Delete ${r.procedure} run for ${r.table}`}
                        onClick={() => setConfirmKey(`run:${r.id}`)}>Delete run</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="space-y-4">
            <Sheet run={currentRun} />
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              setLocalResult('');
              const r = await act(() => run('local-analyze', { path: localPath }));
              if (r) setLocalResult(JSON.stringify(r).slice(0, 1200));
            }}>
              <h3 className="text-[18px] font-black">Concord Local folder</h3>
              <p className="text-[13px] opacity-75">
                {localStatus?.bound
                  ? 'A folder is bound to Analytics. Analysis runs on your device/browser; aggregates only return, raw rows never leave.'
                  : 'No folder is bound to Analytics yet. Bind one of your granted folders in Settings → Local files. Until then nothing is read, written, or run — the path below will say so plainly.'}
              </p>
              <input aria-label="Local data path" className={`${input} mt-2 font-mono`} value={localPath}
                onChange={(e) => setLocalPath(e.target.value)} placeholder="Workspace-relative CSV/JSON path" />
              <button type="submit" disabled={busy || !localPath} className={`${ghost} mt-3`}>
                Analyse local file (aggregates only)</button>
              {localResult && <p className="mt-2 break-words rounded-xl bg-[color:var(--gb-bg)] px-3 py-2 font-mono text-[12px]">{localResult}</p>}
            </form>
          </div>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:var(--gb-line)] pt-3 text-[12.5px] font-semibold opacity-85">
        <span>Files via Green-Bar export · Calendar re-run reminder counted when confirmed ·
          Reading Room / Marketplace / Local link-only, not counted.</span>
      </footer>
    </section>
  );
}
