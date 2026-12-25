'use client';

/**
 * The vocal desk in the Write room: pick a sound, press one button, and the
 * take comes back cleaned, tuned, levelled and in a space. Each step is also
 * here on its own, and the first recording is always one press away.
 */

import { useEffect, useRef, useState } from 'react';
import { AudioWaveform, Check, Loader2, Undo2 } from 'lucide-react';
import { showToast } from '@/components/common/Toasts';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import type { PcmAudio } from '@/lib/daw/render';
import { VOCAL_STYLES, type VocalStyle } from '@/lib/daw/vocal/chain';
import { GENTLE, type CleanSettings } from '@/lib/daw/vocal/clean';
import { cleanNotes, finishDefaults, finishVocal, type FinishedVocal, type FinishOptions } from '@/lib/daw/vocal/finish';
import { cleanTrack, doubleTrack, hasMadeAudio, lineUpTrack, putBack, type MadeAudio, type VocalTools } from '@/lib/daw/vocal/tracks';
import { BeforeAfter } from './BeforeAfter';

const STYLES = Object.keys(VOCAL_STYLES) as VocalStyle[];
const STEPS: Array<{ key: 'tune' | 'polish' | 'space' | 'doubles'; label: string }> = [
  { key: 'tune', label: 'Tune' },
  { key: 'polish', label: 'Tone & level' },
  { key: 'space', label: 'Echo & room' },
  { key: 'doubles', label: 'Add doubles' },
];
const KNOBS: Array<{ key: 'noise' | 'room' | 'breaths'; label: string }> = [
  { key: 'noise', label: 'Noise' }, { key: 'room', label: 'Room echo' }, { key: 'breaths', label: 'Breaths' },
];

type Report = { title: string; notes: string[]; heard?: Pick<FinishedVocal, 'before' | 'after' | 'beforeLufs' | 'afterLufs'> };

/** The desk starts over for each track; the opened section shouldn't close on you when you switch. */
let stepsOpen = false;

export function FinishVocal({ project, track, getAudio, onMade }: {
  project: DAWProject;
  track: DAWTrack | null;
  getAudio: () => Map<string, PcmAudio>;
  /** Store the new recordings, then apply the change as one undoable edit. False when the track changed meanwhile. */
  onMade: (made: MadeAudio[], next: DAWProject, from: DAWProject) => Promise<boolean>;
}) {
  const [o, setO] = useState<FinishOptions>(() => finishDefaults('natural'));
  const [knobs, setKnobs] = useState<CleanSettings>(GENTLE);
  const [leadId, setLeadId] = useState('');
  const [busy, setBusy] = useState<{ label: string; f: number } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const abort = useRef<AbortController | null>(null);
  // The Editor keys this card by track, so leaving the track stops its work.
  useEffect(() => () => abort.current?.abort(), []);

  if (track?.type !== 'audio') {
    return (
      <section className="bo-metal rounded-lg border p-2.5" data-testid="booth-vocal">
        <span className="bo-engrave flex items-center gap-1.5 text-sm"><AudioWaveform className="h-3.5 w-3.5" aria-hidden /> Finish a vocal</span>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">Pick a recorded vocal track. One press cleans it, tunes it and gives it a finished sound.</p>
      </section>
    );
  }

  const others = project.tracks.filter((t) => t.id !== track.id && t.type === 'audio' && !t.doubleOf && t.clips.some((c) => c.type === 'audio'));
  const lead = others.some((t) => t.id === leadId) ? leadId : (others.find((t) => t.role === 'vocal') ?? others[0])?.id ?? '';

  const work = async (first: string, run: (tools: VocalTools) => Promise<{ made: MadeAudio[]; project: DAWProject; report: Report }>) => {
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy({ label: first, f: 0 });
    try {
      const r = await run({ signal: ctl.signal, onProgress: (label, f) => { if (!ctl.signal.aborted) setBusy({ label, f }); } });
      if (ctl.signal.aborted) return;
      if (await onMade(r.made, r.project, project)) setReport(r.report);
    } catch (e) {
      if (!ctl.signal.aborted) showToast('error', e instanceof Error ? e.message : 'The vocal tools could not finish that.');
    } finally {
      if (abort.current === ctl) { abort.current = null; setBusy(null); }
    }
  };

  const finish = () => work('Starting', async (tools) => {
    const r = await finishVocal(project, track.id, getAudio(), o, tools);
    return { made: r.made, project: r.project, report: { title: `${VOCAL_STYLES[o.style].label} vocal, done`, notes: r.notes, heard: r } };
  });
  const clean = () => work('Cleaning up the take', async (tools) => {
    const r = await cleanTrack(project, track.id, getAudio(), knobs, tools);
    const notes = cleanNotes(r.reports);
    return { made: r.made, project: r.project, report: { title: 'Cleaned up', notes: notes.length ? notes : ['The take was already clean.'] } };
  });
  const line = () => work('Lining up the double', async (tools) => {
    const r = await lineUpTrack(project, lead, track.id, getAudio(), 1, tools);
    const notes = [`On average ${Math.round(r.before.averageMs)} ms off the lead before, ${Math.round(r.after.averageMs)} ms now.`];
    if (r.skipped) notes.push(`${r.skipped} clip${r.skipped === 1 ? ' was' : 's were'} left alone: too short, or stretched, pitched or reversed.`);
    if (r.different) notes.push(`${r.different} clip${r.different === 1 ? ' was' : 's were'} left alone: not the same line as the lead.`);
    return { made: r.made, project: r.project, report: { title: 'Lined up', notes } };
  });
  const doubles = () => work('Singing the doubles', async (tools) => {
    const r = await doubleTrack(project, track.id, getAudio(), tools);
    return { made: r.made, project: r.project, report: { title: 'Doubles added', notes: ['Two quiet doubles, left and right, each on its own track.'] } };
  });
  const undoAll = async () => {
    if (await onMade([], putBack(project, track.id), project)) setReport({ title: 'First recording is back', notes: ['Tuning and effects are still on. Take them off in the track’s devices.'] });
  };

  return (
    <section className="bo-metal rounded-lg border p-2.5" data-testid="booth-vocal">
      <span className="bo-engrave flex items-center gap-1.5 text-sm"><AudioWaveform className="h-3.5 w-3.5" aria-hidden /> Finish a vocal</span>
      <p className="mt-0.5 truncate text-[11px] text-zinc-400">Working on <span className="bo-scribble px-1 text-xs">{track.name}</span></p>

      <fieldset disabled={!!busy} className="mt-2">
        <legend className="sr-only">Sound</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {STYLES.map((s) => (
            <button key={s} type="button" aria-pressed={o.style === s} onClick={() => setO((q) => ({ ...q, style: s, tune: VOCAL_STYLES[s].tune }))} className="bo-key h-9 rounded text-xs disabled:opacity-60" data-testid={`booth-vocal-style-${s}`}>{VOCAL_STYLES[s].label}</button>
          ))}
        </div>
        <p className="mt-1 min-h-[2.4em] text-[11px] leading-snug text-zinc-400">{VOCAL_STYLES[o.style].blurb}.</p>
        <label className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-300">
          Clean up
          <select value={o.clean} onChange={(e) => setO((q) => ({ ...q, clean: e.target.value as FinishOptions['clean'] }))} className="h-7 rounded bg-black/40 px-1.5 text-zinc-100 outline-none" data-testid="booth-vocal-clean">
            <option value="off">Leave it as it is</option>
            <option value="gentle">Gentle</option>
            <option value="strong">Strong, for a noisy room</option>
          </select>
        </label>
        <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-zinc-300">
          {STEPS.map((s) => (
            <label key={s.key} className="flex min-h-6 items-center gap-1.5">
              <input type="checkbox" checked={o[s.key]} onChange={(e) => setO((q) => ({ ...q, [s.key]: e.target.checked }))} className="accent-[var(--bo-amber)]" data-testid={`booth-vocal-${s.key}`} /> {s.label}
            </label>
          ))}
        </div>
      </fieldset>

      {busy ? (
        <div className="mt-2" role="status" data-testid="booth-vocal-busy">
          <div className="relative flex h-10 items-center gap-2 overflow-hidden rounded bg-black/40 px-2.5 text-xs text-[var(--bo-soft)]">
            <span className="absolute inset-y-0 left-0 bg-[var(--bo-amber-soft)] transition-[width] duration-300" style={{ width: `${Math.round(busy.f * 100)}%` }} aria-hidden />
            <Loader2 className="relative h-3.5 w-3.5 animate-spin text-[var(--bo-amber)]" aria-hidden />
            <span className="relative min-w-0 flex-1 truncate">{busy.label}</span>
            <button type="button" onClick={() => abort.current?.abort()} className="relative underline" data-testid="booth-vocal-stop">Stop</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => void finish()} aria-pressed="true" className="bo-key mt-2 h-10 w-full rounded text-sm" data-testid="booth-vocal-finish">Finish this vocal</button>
      )}

      {report && !busy && (
        <div className="bo-well bo-land mt-2 rounded-md p-2" data-testid="booth-vocal-report">
          <div className="flex items-center gap-1.5 text-xs text-[var(--bo-cream)]"><Check className="h-3.5 w-3.5 text-[var(--bo-signal)]" aria-hidden /> {report.title}</div>
          <ul className="mt-1 space-y-0.5 text-[11px] leading-snug text-zinc-400">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          {report.heard && (
            <BeforeAfter
              testId="booth-vocal-ab"
              before={{ ...report.heard.before, lufs: report.heard.beforeLufs }}
              after={{ ...report.heard.after, lufs: report.heard.afterLufs }}
            />
          )}
        </div>
      )}
      {!busy && hasMadeAudio(project, track) && (
        <button type="button" onClick={() => void undoAll()} className="mt-1.5 flex min-h-6 items-center gap-1 text-[11px] text-zinc-400 underline hover:text-zinc-100" data-testid="booth-vocal-original"><Undo2 className="h-3 w-3" aria-hidden /> Put the first recording back</button>
      )}

      <details open={stepsOpen} onToggle={(e) => { stepsOpen = e.currentTarget.open; }} className="mt-2 border-t border-[var(--bo-edge)] pt-1.5 text-[11px] text-zinc-300">
        <summary className="cursor-pointer select-none py-1 text-zinc-400 hover:text-zinc-100" data-testid="booth-vocal-steps">One step at a time</summary>
        <fieldset disabled={!!busy} className="space-y-1.5 pt-1">
          <legend className="sr-only">Single steps</legend>
          {KNOBS.map((k) => (
            <label key={k.key} className="flex items-center gap-2">
              <span className="w-16 flex-shrink-0">{k.label}</span>
              <input type="range" min={0} max={100} value={Math.round(knobs[k.key] * 100)} onChange={(e) => setKnobs((q) => ({ ...q, [k.key]: Number(e.target.value) / 100 }))} className="min-w-0 flex-1 accent-[var(--bo-amber)]" aria-label={`${k.label} amount`} data-testid={`booth-vocal-knob-${k.key}`} />
              <span className="w-8 text-right tabular-nums text-zinc-500">{Math.round(knobs[k.key] * 100)}%</span>
            </label>
          ))}
          <label className="flex min-h-6 items-center gap-1.5"><input type="checkbox" checked={knobs.pops} onChange={(e) => setKnobs((q) => ({ ...q, pops: e.target.checked }))} className="accent-[var(--bo-amber)]" /> Take out mic pops</label>
          <button type="button" onClick={() => void clean()} className="bo-key h-8 w-full rounded disabled:opacity-60" data-testid="booth-vocal-clean-only">Clean up only</button>
          <button type="button" onClick={() => void doubles()} className="bo-key h-8 w-full rounded disabled:opacity-60" data-testid="booth-vocal-double">Make doubles from this take</button>
          {others.length > 0 ? (
            <div className="flex gap-1.5">
              <button type="button" onClick={() => void line()} className="bo-key h-8 flex-1 rounded disabled:opacity-60" data-testid="booth-vocal-lineup">Line up with</button>
              <select value={lead} onChange={(e) => setLeadId(e.target.value)} aria-label="Lead vocal to line up with" className="h-8 min-w-0 flex-1 rounded bg-black/40 px-1.5 text-zinc-100 outline-none" data-testid="booth-vocal-lead">
                {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          ) : <p className="leading-snug text-zinc-500">Recorded a double yourself? Put it on its own track and it can be lined up with the lead here.</p>}
        </fieldset>
      </details>
    </section>
  );
}
