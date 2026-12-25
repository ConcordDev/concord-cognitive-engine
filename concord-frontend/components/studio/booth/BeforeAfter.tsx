'use client';

/**
 * Two recordings of the same bars, playing in step, with a switch between
 * them. The louder one is turned down to the quieter one, so what you hear
 * change is the sound and not the volume.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { getStudioEngine } from '@/lib/daw/playback-engine';

export interface Listenable { channels: Float32Array[]; sampleRate: number; lufs: number }

const FADE = 0.015;

export function BeforeAfter({ before, after, testId }: { before: Listenable; after: Listenable; testId: string }) {
  const [playing, setPlaying] = useState(false);
  const [side, setSide] = useState<'before' | 'after'>('after');
  const live = useRef<{ stop: () => void; gains: Record<'before' | 'after', GainNode> } | null>(null);

  const stop = useCallback(() => {
    live.current?.stop();
    live.current = null;
    setPlaying(false);
  }, []);
  // A new result, or leaving the room, ends the old one.
  useEffect(() => stop, [before, after, stop]);

  const play = () => {
    const engine = getStudioEngine();
    engine.stop();
    const ctx = engine.ctx;
    void ctx.resume?.();
    const quieter = Math.min(before.lufs, after.lufs);
    const at = ctx.currentTime + 0.05;
    const gains = {} as Record<'before' | 'after', GainNode>;
    const sources: AudioBufferSourceNode[] = [];
    for (const [name, pcm] of [['before', before], ['after', after]] as const) {
      const buf = ctx.createBuffer(pcm.channels.length, pcm.channels[0].length, pcm.sampleRate);
      pcm.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const level = ctx.createGain();
      level.gain.value = Number.isFinite(quieter) && Number.isFinite(pcm.lufs) ? Math.pow(10, (quieter - pcm.lufs) / 20) : 1;
      const gate = ctx.createGain();
      gate.gain.value = name === side ? 1 : 0;
      src.connect(level).connect(gate).connect(ctx.destination);
      src.start(at);
      gains[name] = gate;
      sources.push(src);
    }
    const me = { gains, stop: () => { for (const s of sources) { s.onended = null; try { s.stop(); } catch { /* already over */ } } gains.before.disconnect(); gains.after.disconnect(); } };
    sources[1].onended = () => { if (live.current === me) stop(); };
    live.current = me;
    setPlaying(true);
  };

  const pick = (next: 'before' | 'after') => {
    setSide(next);
    const g = live.current?.gains;
    if (!g) return;
    const now = getStudioEngine().ctx.currentTime;
    g.before.gain.setTargetAtTime(next === 'before' ? 1 : 0, now, FADE);
    g.after.gain.setTargetAtTime(next === 'after' ? 1 : 0, now, FADE);
  };

  return (
    <div className="mt-2 flex gap-1" role="group" aria-label="Compare before and after" data-testid={testId}>
      <button type="button" onClick={playing ? stop : play} aria-label={playing ? 'Stop' : 'Play the comparison'} className="bo-key flex h-9 w-10 flex-shrink-0 items-center justify-center rounded" data-testid={`${testId}-play`}>
        {playing ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
      </button>
      {(['before', 'after'] as const).map((s) => (
        <button key={s} type="button" aria-pressed={side === s} onClick={() => pick(s)} className="bo-key h-9 flex-1 rounded text-xs" data-testid={`${testId}-${s}`}>{s === 'before' ? 'Before' : 'After'}</button>
      ))}
    </div>
  );
}
