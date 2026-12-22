'use client';

/**
 * MhReportPanel — a summary you choose the contents of, for a care provider.
 * Nothing is included unless you tick it; the journal is off by default and
 * only its titles are ever shared. Download as PDF (print), text or CSV.
 */

import { useCallback, useState } from 'react';
import { Loader2, FileText, Download } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface ReportSummary {
  periodDays: number; from: string; to: string; sections: string[];
  moodEntries?: number; avgMood?: number | null; lowestMood?: number | null; highestMood?: number | null;
  sleepNights?: number; avgSleepHours?: number | null;
  mindfulnessSessions?: number; mindfulnessMinutes?: number;
  checkupsTaken?: number;
  worksheetsCompleted?: number; gratitudeEntries?: number; journalEntries?: number;
}
interface MoodPoint { date: string; mood: number }
interface ReportResult { summary: ReportSummary; csv: string; text: string; moodLog?: MoodPoint[] }

const RANGES = [7, 30, 90] as const;
const SECTIONS: Array<{ id: string; label: string; note?: string }> = [
  { id: 'mood', label: 'Mood check-ins' },
  { id: 'sleep', label: 'Sleep' },
  { id: 'practice', label: 'Practice (minutes sat)' },
  { id: 'checkups', label: 'Check-ups (PHQ-9, GAD-7)', note: 'Scores only, never your answers.' },
  { id: 'worksheets', label: 'Worksheets completed' },
  { id: 'gratitude', label: 'Gratitude entries' },
  { id: 'journal', label: 'Journal (titles only)', note: 'Never includes what you wrote.' },
];

/** Mood over time as a small line chart (SVG so it prints). */
export function MoodChart({ points }: { points: MoodPoint[] }) {
  if (points.length < 2) return <p className="text-[11px] text-zinc-400 italic">Not enough check-ins for a chart yet.</p>;
  const w = 320, h = 90, pad = 8;
  const xs = (i: number) => pad + (i * (w - pad * 2)) / (points.length - 1);
  const ys = (m: number) => h - pad - ((m - 1) / 4) * (h - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(p.mood).toFixed(1)}`).join(' ');
  return (
    <svg role="img" aria-label={`Mood from ${points[0].date} to ${points[points.length - 1].date}, scale 1 to 5`} viewBox={`0 0 ${w} ${h}`} className="w-full h-24">
      {[1, 3, 5].map((m) => <line key={m} x1={pad} x2={w - pad} y1={ys(m)} y2={ys(m)} stroke="#3f3f46" strokeDasharray="2 3" />)}
      <path d={d} fill="none" stroke="#7dd3a8" strokeWidth="2" />
      {points.map((p, i) => <circle key={p.date + i} cx={xs(i)} cy={ys(p.mood)} r="2.5" fill="#7dd3a8" />)}
    </svg>
  );
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function printReport(report: ReportResult) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) { iframe.remove(); return false; }
  doc.open();
  doc.write(`<!doctype html><title>Mind report</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}pre{white-space:pre-wrap;font:inherit}</style><pre>${esc(report.text)}</pre>`);
  doc.close();
  iframe.contentWindow?.focus();
  iframe.contentWindow?.print();
  setTimeout(() => iframe.remove(), 1500);
  return true;
}

export function MhReportPanel() {
  const [days, setDays] = useState<typeof RANGES[number]>(30);
  const [picked, setPicked] = useState<string[]>(['mood', 'sleep', 'practice']);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const generate = useCallback(async () => {
    if (picked.length === 0) { setError('Pick at least one thing to include.'); return; }
    setLoading(true);
    setError(null);
    const r = await lensRun('mental-health', 'therapist-report', { days, sections: picked });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not make the report.'); setLoading(false); return; }
    setReport((r.data?.result as ReportResult | null) || null);
    setLoading(false);
  }, [days, picked]);

  const download = (content: string, ext: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mind-report-${new Date().toISOString().slice(0, 10)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = report?.summary;

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300">
        <FileText className="w-3.5 h-3.5 text-sky-400" /> Report for a care provider
      </h3>

      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      <fieldset className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 space-y-2">
        <legend className="px-1 text-[11px] text-zinc-400">Include</legend>
        {SECTIONS.map((x) => (
          <label key={x.id} className="flex items-start gap-2 text-sm text-zinc-200 min-h-[32px]">
            <input type="checkbox" className="mt-1" checked={picked.includes(x.id)} onChange={() => toggle(x.id)} />
            <span>{x.label}{x.note && <span className="block text-[11px] text-zinc-400">{x.note}</span>}</span>
          </label>
        ))}
      </fieldset>

      <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 flex items-center gap-2">
        <span className="text-[11px] text-zinc-400">Period</span>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button key={r} type="button" aria-pressed={r === days} onClick={() => setDays(r)}
              className={r === days
                ? 'px-3 py-2 text-xs rounded-lg bg-sky-600 text-white'
                : 'px-3 py-2 text-xs rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}>
              {r} days
            </button>
          ))}
        </div>
        <button type="button" onClick={generate} disabled={loading}
          className="ml-auto px-4 py-2 text-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white rounded-lg">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Make report'}
        </button>
      </div>

      {s && report && (
        <>
          {s.sections.includes('mood') && (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
              <p className="text-[10px] text-zinc-400 uppercase mb-1">Mood over time</p>
              <MoodChart points={report.moodLog || []} />
            </div>
          )}
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
            <p className="text-[10px] text-zinc-400 uppercase mb-1">Preview · {s.from} → {s.to}</p>
            <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-300 leading-relaxed max-h-48 overflow-y-auto">{report.text}</pre>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { if (!printReport(report)) setError('Could not open the print dialog.'); }}
              className="flex items-center gap-1 px-3 py-2 text-xs bg-sky-600 hover:bg-sky-500 text-white rounded-lg">
              <Download className="w-3.5 h-3.5" /> PDF
            </button>
            <button type="button" onClick={() => download(report.text, 'txt', 'text/plain')}
              className="flex items-center gap-1 px-3 py-2 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg">
              <Download className="w-3.5 h-3.5" /> Text
            </button>
            {s.sections.includes('mood') && (
              <button type="button" onClick={() => download(report.csv, 'csv', 'text/csv')}
                className="flex items-center gap-1 px-3 py-2 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg">
                <Download className="w-3.5 h-3.5" /> Mood CSV
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-400 italic">
            Self-reported tracking, not a clinical assessment. Share only with people you trust.
          </p>
        </>
      )}

      {!s && !loading && (
        <p className="text-[11px] text-zinc-400 italic py-4 text-center">
          Tick what to include, then make a report for a therapist or doctor.
        </p>
      )}
    </div>
  );
}
