'use client';

/**
 * Reference track A/B for the master rail. A is the mix, B is a finished
 * song loaded from disk. The reference plays under the song position, at
 * the mix's loudness when matching is on, and is never saved or exported.
 */

import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { REF_OFFSET_LIMIT_SEC, type ReferenceControl } from '@/lib/daw/reference';

export const REF_POLL_MS = 500;

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function matchLabel(control: Pick<ReferenceControl, 'isMatch' | 'mixMeasured' | 'gainDb'>): string {
  if (!control.isMatch()) return 'Plays at its own level.';
  if (!control.mixMeasured()) return 'Play the song for a few seconds and the reference will be matched to it.';
  const g = control.gainDb();
  if (Math.abs(g) < 0.05) return 'Already at the same loudness as your mix.';
  return `Turned ${g < 0 ? 'down' : 'up'} ${Math.abs(g).toFixed(1)} dB to match your mix.`;
}

export function ReferenceAB({ control, children }: { control?: ReferenceControl; /** Shown once a reference is loaded. */ children?: ReactNode }) {
  const ctl: ReferenceControl | undefined = control ?? getStudioEngine().referenceControl;
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const info = ctl?.info() ?? null;
  const active = !!ctl?.isActive();

  // The match gain moves as the mix is measured; refresh the readout now and then.
  useEffect(() => {
    if (!info) return;
    const id = setInterval(refresh, REF_POLL_MS);
    return () => clearInterval(id);
  }, [info]);

  if (!ctl) return null;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await ctl.load(file.name, await file.arrayBuffer());
    } catch (e) {
      setError(e instanceof Error && e.message.includes('too large') ? e.message : 'That file could not be read as audio.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
      refresh();
    }
  };

  const set = (fn: () => void) => { fn(); refresh(); };

  return (
    <div className="bo-well mt-2 rounded-md p-2 text-[11px]" data-testid="booth-reference">
      <div className="flex items-center justify-between">
        <span className="bo-engrave text-[10px]">Reference A/B</span>
        {info && (
          <button type="button" onClick={() => set(() => ctl.clear())} className="text-[10px] text-zinc-500 hover:text-white" data-testid="booth-reference-clear">Remove</button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="audio/*"
        className="sr-only"
        aria-label="Load a reference track"
        data-testid="booth-reference-file"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {!info ? (
        <>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="bo-key mt-1.5 h-8 w-full rounded text-[11px]" data-testid="booth-reference-load">
            {busy ? 'Reading…' : 'Load a reference track'}
          </button>
          <p className="mt-1 text-[10px] leading-snug text-zinc-500">Load a finished song you love, then compare it with yours or master yours to match its tone and loudness. It stays in this session only: it isn&apos;t saved with the project or put in exports.</p>
        </>
      ) : (
        <>
          <div className="mt-1 truncate text-zinc-300" title={info.name} data-testid="booth-reference-name">{info.name}</div>
          <div className="text-[10px] text-zinc-500" data-testid="booth-reference-meta">
            {Number.isFinite(info.lufs) ? `${info.lufs.toFixed(1)} LUFS` : 'Silent'} · {fmtTime(info.durationSec)}
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1" role="group" aria-label="Listen to">
            <button type="button" aria-pressed={!active} onClick={() => set(() => ctl.setActive(false))} className={`h-8 rounded text-[11px] ${!active ? 'bg-emerald-500/30 text-white' : 'bo-key'}`} data-testid="booth-reference-a">A · Mix</button>
            <button type="button" aria-pressed={active} onClick={() => set(() => ctl.setActive(true))} className={`h-8 rounded text-[11px] ${active ? 'bg-amber-500/30 text-white' : 'bo-key'}`} data-testid="booth-reference-b">B · Reference</button>
          </div>
          <label className="mt-1.5 flex items-center gap-1.5">
            <input type="checkbox" checked={ctl.isMatch()} onChange={(e) => set(() => ctl.setMatch(e.target.checked))} data-testid="booth-reference-match" />
            Match loudness
          </label>
          <p className="text-[10px] leading-snug text-zinc-500" data-testid="booth-reference-gain">{matchLabel(ctl)}</p>
          <label className="mt-1.5 flex items-center justify-between gap-2">
            <span>Offset</span>
            <span className="flex items-center gap-1">
              <input
                type="number"
                step={0.1}
                min={-REF_OFFSET_LIMIT_SEC}
                max={REF_OFFSET_LIMIT_SEC}
                value={ctl.offset()}
                onChange={(e) => set(() => ctl.setOffset(Number(e.target.value)))}
                aria-label="Reference offset in seconds"
                className="w-14 rounded bg-black/30 px-1 text-right"
                data-testid="booth-reference-offset"
              />
              s
            </span>
          </label>
          <p className="mt-1 text-[10px] leading-snug text-zinc-500">The reference follows the playhead. A positive offset skips into it and a negative one starts it later. Meters keep showing your mix.</p>
          {children}
        </>
      )}
      {error && <p className="mt-1 text-[10px] text-red-400" role="alert" data-testid="booth-reference-error">{error}</p>}
    </div>
  );
}
