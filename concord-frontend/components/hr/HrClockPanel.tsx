'use client';

/**
 * HrClockPanel — the Clock. The owner punches people in and out here (workers punch themselves
 * from their own phone view), approves shifts so they count toward pay, adds a missed punch with a
 * reason, and reads the weekly timesheet. Times show in the business time zone.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, LogIn, LogOut, Coffee, Check, Download } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { announcePunch, StampMark } from './StampMark';
import { downloadFile, fmtInZone, hoursHm, plural, adoptDeviceZone } from './hrFormat';

interface Employee { id: string; name: string; status?: string }
interface ClockEntry {
  id: string; employeeId: string; employeeName: string; employeeStatus?: string;
  clockIn: string; clockOut: string | null; hours: number; note: string | null;
  approved?: boolean; onBreak?: boolean; source?: string; correctionReason?: string; breakMinutes?: number;
}
interface SheetRow { employeeId: string; employeeName: string; perDay: number[]; total: number; overtime: number }

const input = 'bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100';
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function HrClockPanel() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [entries, setEntries] = useState<ClockEntry[]>([]);
  const [timeZone, setTimeZone] = useState('UTC');
  const [pending, setPending] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState('');
  const [sheet, setSheet] = useState<{ weekStart: string; rows: SheetRow[] } | null>(null);
  const [tzDraft, setTzDraft] = useState('');
  const [fix, setFix] = useState({ employeeId: '', day: '', from: '', to: '', breakMinutes: '', reason: '' });
  const [showFix, setShowFix] = useState(false);
  const [stamp, setStamp] = useState<{ employeeId: string; kind: 'IN' | 'OUT'; at: string } | null>(null);

  const refresh = useCallback(async () => {
    const [e, t, w] = await Promise.all([
      lensRun('hr', 'employee-list', {}),
      lensRun('hr', 'timeclock-list', {}),
      lensRun('hr', 'timesheet-week', {}),
    ]);
    setEmployees(((e.data?.result?.employees as Employee[]) || []).filter((x) => x.status !== 'terminated'));
    setEntries((t.data?.result?.entries as ClockEntry[]) || []);
    setTimeZone(await adoptDeviceZone((t.data?.result?.timeZone as string) || 'UTC', t.data?.result?.timeZoneSet as boolean | undefined, (z) => lensRun('hr', 'hr-settings-set', { timeZone: z })));
    setPending((t.data?.result?.pendingApproval as number) || 0);
    setSheet(w.data?.ok ? { weekStart: w.data.result.weekStart, rows: w.data.result.rows } : null);
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const open = useMemo(() => entries.find((e) => e.employeeId === who && !e.clockOut) || null, [entries, who]);

  const act = async (action: string, input: Record<string, unknown>) => {
    const r = await lensRun('hr', action, input);
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'That did not work.'); return false; }
    setError(null);
    // The stamp is printed only now, after the server confirmed the punch.
    if (action === 'clock-in' || action === 'clock-out') {
      const entry = r.data?.result?.entry as { employeeId?: string; clockIn?: string; clockOut?: string | null } | undefined;
      const employeeId = entry?.employeeId || (input.employeeId as string | undefined) || who;
      const kind = action === 'clock-in' ? 'IN' : 'OUT';
      const at = (kind === 'IN' ? entry?.clockIn : entry?.clockOut) || new Date().toISOString();
      setStamp({ employeeId, kind, at });
      announcePunch({ employeeId, kind, at });
    }
    await refresh();
    return true;
  };

  const approveAll = () => act('timeclock-approve', { from: '2000-01-01', to: '2999-12-31' });
  const saveTz = async () => {
    const r = await lensRun('hr', 'hr-settings-set', { timeZone: tzDraft.trim() });
    if (r.data?.ok === false) { setError(r.data?.message || 'That is not a time zone name.'); return; }
    setError(null); setTzDraft('');
    await refresh();
  };
  const csv = async () => {
    const r = await lensRun('hr', 'timeclock-export', {});
    const out = r.data?.ok ? r.data.result : null;
    if (out?.csv != null) downloadFile(out.fileName, out.mime, out.csv);
  };
  const addFix = async () => {
    const { employeeId, day, from, to, reason, breakMinutes } = fix;
    if (!employeeId || !day || !from || !to) { setError('Pick the person, the day, and the start and end times.'); return; }
    // The shift is typed in the business time zone; send it as UTC instants using that zone's offset.
    const toIso = (t: string) => zonedToIso(day, t, timeZone);
    const ok = await act('timeclock-correct', { employeeId, clockIn: toIso(from), clockOut: toIso(to), reason, breakMinutes: Number(breakMinutes) || 0 });
    if (ok) { setFix({ employeeId: '', day: '', from: '', to: '', breakMinutes: '', reason: '' }); setShowFix(false); }
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Person to punch" value={who} onChange={(e) => setWho(e.target.value)} className={input}>
            <option value="">Choose a person</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {stamp && stamp.employeeId === who && <StampMark kind={stamp.kind} time={fmtInZone(stamp.at, timeZone).replace(/^.*, /, '')} fresh />}
          {who && !open && (
            <button type="button" onClick={() => act('clock-in', { employeeId: who })}
              className="flex items-center gap-1 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg px-3 py-1.5">
              <LogIn className="w-3.5 h-3.5" /> Clock in
            </button>
          )}
          {who && open && (
            <>
              <span className="text-xs text-emerald-300">Clocked in since {fmtInZone(open.clockIn, timeZone)}{open.onBreak ? ' · on break' : ''}</span>
              {open.onBreak
                ? <button type="button" onClick={() => act('break-end', { id: open.id })} className="flex items-center gap-1 border border-zinc-600 text-zinc-100 text-xs rounded-lg px-3 py-1.5"><Coffee className="w-3.5 h-3.5" /> End break</button>
                : <button type="button" onClick={() => act('break-start', { id: open.id })} className="flex items-center gap-1 border border-zinc-600 text-zinc-100 text-xs rounded-lg px-3 py-1.5"><Coffee className="w-3.5 h-3.5" /> Start break</button>}
              <button type="button" onClick={() => act('clock-out', { id: open.id })} className="flex items-center gap-1 bg-rose-700/80 text-white text-xs font-medium rounded-lg px-3 py-1.5"><LogOut className="w-3.5 h-3.5" /> Clock out</button>
            </>
          )}
        </div>
        <p className="text-[11px] text-zinc-400">Workers punch themselves in from their own phone: make an invite in People, under Worker access. Times show in {timeZone}.</p>
      </div>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-zinc-300">Shifts {pending > 0 && <span className="ml-1 text-amber-300">{plural(pending, 'shift')} waiting for approval</span>}</h3>
          <div className="flex gap-2">
            {pending > 0 && <button type="button" onClick={approveAll} className="flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-emerald-700 text-emerald-300"><Check className="w-3 h-3" /> Approve all</button>}
            <button type="button" onClick={() => setShowFix((v) => !v)} className="text-[11px] px-2 py-1 rounded border border-zinc-700 text-zinc-300">Add a missed punch</button>
            <button type="button" onClick={csv} className="flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-zinc-700 text-zinc-300"><Download className="w-3 h-3" /> CSV</button>
          </div>
        </div>
        {showFix && (
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
            <select aria-label="Missed punch person" value={fix.employeeId} onChange={(e) => setFix({ ...fix, employeeId: e.target.value })} className={input}>
              <option value="">Person</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <input aria-label="Day" type="date" value={fix.day} onChange={(e) => setFix({ ...fix, day: e.target.value })} className={input} />
            <input aria-label="Start time" type="time" value={fix.from} onChange={(e) => setFix({ ...fix, from: e.target.value })} className={input} />
            <input aria-label="End time" type="time" value={fix.to} onChange={(e) => setFix({ ...fix, to: e.target.value })} className={input} />
            <input aria-label="Break minutes" inputMode="numeric" placeholder="Break min" value={fix.breakMinutes} onChange={(e) => setFix({ ...fix, breakMinutes: e.target.value })} className={input} />
            <input aria-label="Why add this punch" placeholder="Why (required)" value={fix.reason} onChange={(e) => setFix({ ...fix, reason: e.target.value })} className={cn(input, 'col-span-2 md:col-span-4')} />
            <button type="button" onClick={addFix} className="col-span-2 bg-emerald-700 text-white text-xs rounded-lg px-2 py-1.5">Add shift (needs approval)</button>
          </div>
        )}
        {entries.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No shifts yet. Pick a person above and clock them in, or have them punch in from their phone.</p>
        ) : (
          <ul className="space-y-1">
            {entries.slice(0, 60).map((en) => (
              <li key={en.id} className="flex items-center justify-between gap-2 bg-zinc-900/70 border border-zinc-800 rounded-lg px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs text-zinc-200">{en.employeeName}{en.employeeStatus === 'terminated' ? ' (former)' : ''}</p>
                  <p className="text-[10px] text-zinc-400 break-words">
                    {fmtInZone(en.clockIn, timeZone)}{en.clockOut ? ` to ${fmtInZone(en.clockOut, timeZone)}` : ' (open)'}
                    {en.breakMinutes ? ` · ${Math.round(en.breakMinutes)} min break` : ''}
                    {en.source === 'correction' ? ` · added by hand: ${en.correctionReason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {en.clockOut && <span className="text-[11px] tabular-nums text-zinc-100">{hoursHm(en.hours)}</span>}
                  {en.clockOut && !en.approved && (
                    <button type="button" aria-label={`Approve ${en.employeeName}'s shift`} onClick={() => act('timeclock-approve', { id: en.id })}
                      className="text-[10px] px-2 py-1 rounded border border-emerald-700 text-emerald-300">Approve</button>
                  )}
                  {en.clockOut && en.approved && <span className="text-[10px] text-emerald-300">Approved</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-xs font-semibold text-zinc-300 mb-2">Week of {sheet?.weekStart}</h3>
        {!sheet || sheet.rows.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No finished shifts this week.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead><tr className="text-zinc-400 text-left border-b border-zinc-800">
                <th className="py-1.5 pr-2">Person</th>{DOW.map((d) => <th key={d} className="py-1.5 px-1 text-right">{d}</th>)}
                <th className="py-1.5 px-2 text-right">Total</th><th className="py-1.5 pl-2 text-right">Overtime</th>
              </tr></thead>
              <tbody>
                {sheet.rows.map((r) => (
                  <tr key={r.employeeId} className="border-b border-zinc-900 text-zinc-300">
                    <td className="py-1.5 pr-2 text-zinc-100">{r.employeeName}</td>
                    {r.perDay.map((h, i) => <td key={i} className="py-1.5 px-1 text-right tabular-nums">{h ? hoursHm(h) : ''}</td>)}
                    <td className="py-1.5 px-2 text-right tabular-nums text-zinc-100">{hoursHm(r.total)}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums text-amber-300">{r.overtime ? hoursHm(r.overtime) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
        <span>Business time zone: <span className="text-zinc-200">{timeZone}</span></span>
        <input aria-label="Time zone name" placeholder="America/New_York" value={tzDraft} onChange={(e) => setTzDraft(e.target.value)} className={cn(input, 'w-44')} />
        <button type="button" onClick={saveTz} disabled={!tzDraft.trim()} className="px-2 py-1 rounded border border-zinc-700 text-zinc-300 disabled:opacity-40">Change</button>
      </section>
    </div>
  );
}

/** "2026-12-07" + "08:00" typed in a time zone -> the UTC instant, as an ISO string. */
export function zonedToIso(day: string, time: string, timeZone: string): string {
  const guess = new Date(`${day}T${time}:00Z`);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(guess);
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return new Date(guess.getTime() - (asUtc - guess.getTime())).toISOString();
  } catch {
    return guess.toISOString();
  }
}
