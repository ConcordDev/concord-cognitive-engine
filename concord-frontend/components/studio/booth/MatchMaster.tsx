'use client';

/** Master the song to the loaded reference: its tone, width and loudness, shown as two curves before and after. */

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { DAWProject } from '@/lib/daw/types';
import type { PcmAudio } from '@/lib/daw/render';
import type { ReferenceControl } from '@/lib/daw/reference';
import { matchMaster, type MatchResult } from '@/lib/daw/match-master';
import { BeforeAfter } from './BeforeAfter';

const W = 220;
const H = 72;
const SPAN = 18;

function path(tone: number[]): string {
  return tone.map((v, i) => {
    const x = (i / (tone.length - 1)) * W;
    const y = H / 2 - (Math.max(-SPAN, Math.min(SPAN, v)) / SPAN) * (H / 2);
    return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join('');
}

export function MatchMaster({ project, control, getAudio, onProject }: {
  project: DAWProject;
  control: ReferenceControl;
  getAudio: () => Map<string, PcmAudio>;
  /** Apply the mastering settings as one undoable edit. */
  onProject: (next: DAWProject) => void;
}) {
  const [amount, setAmount] = useState(80);
  const [busy, setBusy] = useState<{ label: string; f: number } | null>(null);
  const [res, setRes] = useState<MatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const info = control.info();
    const pcm = control.audio?.();
    if (!info || !pcm) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setError(null);
    setBusy({ label: 'Listening to both songs', f: 0 });
    try {
      const r = await matchMaster(project, getAudio(), { name: info.name, pcm }, { amount: amount / 100, signal: ctl.signal, onProgress: (label, f) => { if (!ctl.signal.aborted) setBusy({ label, f }); } });
      if (ctl.signal.aborted) return;
      onProject(r.project);
      setRes(r);
    } catch (e) {
      if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : 'The match could not be made.');
    } finally {
      if (abort.current === ctl) { abort.current = null; setBusy(null); }
    }
  };

  return (
    <div className="mt-2 border-t border-[var(--bo-edge)] pt-2" data-testid="booth-match">
      <label className="flex items-center gap-2 text-[11px] text-zinc-300">
        <span className="flex-shrink-0">Tone match</span>
        <input type="range" min={0} max={100} step={5} value={amount} onChange={(e) => setAmount(Number(e.target.value))} disabled={!!busy} className="min-w-0 flex-1 accent-[var(--bo-amber)]" aria-label="How much of the reference's tone to take on" data-testid="booth-match-amount" />
        <span className="w-8 text-right tabular-nums text-zinc-500">{amount}%</span>
      </label>
      {busy ? (
        <div className="relative mt-1.5 flex h-9 items-center gap-2 overflow-hidden rounded bg-black/40 px-2 text-[11px] text-[var(--bo-soft)]" role="status" data-testid="booth-match-busy">
          <span className="absolute inset-y-0 left-0 bg-[var(--bo-amber-soft)] transition-[width] duration-300" style={{ width: `${Math.round(busy.f * 100)}%` }} aria-hidden />
          <Loader2 className="relative h-3.5 w-3.5 animate-spin text-[var(--bo-amber)]" aria-hidden />
          <span className="relative min-w-0 flex-1 truncate">{busy.label}</span>
          <button type="button" className="relative underline" onClick={() => abort.current?.abort()}>Stop</button>
        </div>
      ) : (
        <button type="button" onClick={() => void run()} aria-pressed="true" className="bo-key mt-1.5 h-9 w-full rounded text-xs" data-testid="booth-match-run">Master my song to match</button>
      )}
      {error && <p className="mt-1 text-[11px] text-red-400" role="alert" data-testid="booth-match-error">{error}</p>}
      {res && !busy && (
        <div className="bo-land mt-2" data-testid="booth-match-result">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded bg-black/40" role="img" aria-label={`Tone from bass to treble. Your song was ${res.toneGapBefore.toFixed(1)} dB away from the reference and is now ${res.toneGapAfter.toFixed(1)} dB away.`}>
            <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--bo-edge-strong)" />
            <path d={path(res.mixTone)} fill="none" stroke="var(--bo-muted)" strokeWidth="1" strokeDasharray="3 3" />
            <path d={path(res.refTone)} fill="none" stroke="var(--bo-cue)" strokeWidth="1.5" />
            <path d={path(res.resultTone)} fill="none" stroke="var(--bo-amber)" strokeWidth="2" />
          </svg>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[10px]">
            <span className="text-[var(--bo-muted)]">Dashed: before</span>
            <span className="text-[var(--bo-cue)]">Blue: reference</span>
            <span className="text-[var(--bo-amber)]">Amber: now</span>
          </div>
          <dl className="mt-1.5 grid grid-cols-[1fr_auto_auto] gap-x-3 text-[11px] tabular-nums text-zinc-300">
            <dt className="text-zinc-500">Tone apart</dt><dd>{res.toneGapBefore.toFixed(1)}</dd><dd className="text-[var(--bo-amber)]" data-testid="booth-match-tone">{res.toneGapAfter.toFixed(1)} dB</dd>
            <dt className="text-zinc-500">Loudness</dt><dd>{res.beforeLufs.toFixed(1)}</dd><dd className="text-[var(--bo-amber)]" data-testid="booth-match-lufs">{res.afterLufs.toFixed(1)} LUFS</dd>
            <dt className="text-zinc-500">Reference</dt><dd /><dd>{res.refLufs.toFixed(1)} LUFS</dd>
          </dl>
          <BeforeAfter testId="booth-match-ab" before={{ ...res.before, lufs: res.beforeLufs }} after={{ ...res.after, lufs: res.afterLufs }} />
          <ul className="mt-1.5 space-y-0.5 text-[11px] leading-snug text-zinc-400">{res.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
