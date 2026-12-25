'use client';

/**
 * The tape machine on the Studio's front desk. Whatever session you listen to
 * is on it: the reels turn, the needle moves and the playhead travels only
 * while that session is really playing.
 */

import { useEffect, useMemo, useRef } from 'react';
import { Loader2, Play, Square } from 'lucide-react';
import type { StudioTemplate } from '@/lib/daw/templates';
import type { SessionMap } from '@/lib/daw/session-map';
import type { PreviewPlayer, PreviewState } from '@/lib/daw/sounds/preview';
import { VuMeter } from '../../booth/VuMeter';
import { SessionMapView } from './SessionMapView';

function Reel({ innerRef, fill }: { innerRef: React.RefObject<SVGGElement>; fill: number }) {
  return (
    <svg viewBox="0 0 100 100" className="h-20 w-20 lg:h-28 lg:w-28" aria-hidden>
      <circle cx="50" cy="50" r="49" fill="#0b0807" stroke="rgba(255,226,190,.14)" />
      <circle cx="50" cy="50" r={fill} fill="#3b2417" stroke="#5a3a26" strokeWidth="0.8" />
      <g ref={innerRef} style={{ transformOrigin: '50px 50px' }}>
        <path d="M50 2a48 48 0 0 1 0 96a48 48 0 0 1 0-96ZM50 12a13 13 0 0 0-11 20a20 20 0 0 1 22 0a13 13 0 0 0-11-20ZM17 69a13 13 0 0 0 23 0a20 20 0 0 1-11-19a13 13 0 0 0-12 19ZM83 69a13 13 0 0 1-23 0a20 20 0 0 0 11-19a13 13 0 0 1 12 19Z" fillRule="evenodd" fill="url(#bo-reel)" stroke="rgba(0,0,0,.5)" strokeWidth="0.6" />
        <circle cx="50" cy="50" r="10" fill="#17110e" stroke="rgba(255,226,190,.25)" />
        <path d="M50 42v16M43 46l14 8M57 46l-14 8" stroke="#9c8f7f" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function TapeDeck({ template, map, player, state, opening, onPlay, onStop, onOpen }: {
  template: StudioTemplate;
  map: SessionMap;
  player: PreviewPlayer;
  state: PreviewState | null;
  opening: boolean;
  onPlay: () => void;
  onStop: () => void;
  onOpen: () => void;
}) {
  const left = useRef<SVGGElement>(null);
  const right = useRef<SVGGElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const playing = !!state && !state.loading && !state.error;
  const loading = !!state?.loading;
  const seconds = (map.beats * 60) / template.bpm;
  const still = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);

  useEffect(() => {
    const show = (beat: number) => {
      const part = Math.min(1, Math.max(0, beat / map.beats));
      if (head.current) head.current.style.left = `${part * 100}%`;
      if (time.current) time.current.textContent = clock(part * seconds);
      if (!still) for (const r of [left, right]) if (r.current) r.current.style.transform = `rotate(${(beat * 60 * 34) / template.bpm}deg)`;
    };
    if (!playing) { show((template.from || 0) * 4); return; }
    let raf = 0;
    const tick = () => { show(player.beat()); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [map.beats, player, playing, seconds, still, template.bpm, template.from]);

  return (
    <section className="bo-metal rounded-xl border p-3 sm:p-4" aria-label="Tape machine" data-testid="studio-deck" data-playing={playing}>
      <svg width="0" height="0" className="absolute" aria-hidden><defs><linearGradient id="bo-reel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d9cfc0" /><stop offset=".45" stopColor="#8f857a" /><stop offset="1" stopColor="#5f574f" /></linearGradient></defs></svg>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch">
        <div className="flex items-center justify-center gap-3 lg:gap-5">
          <div className="bo-well flex items-center gap-2 rounded-xl p-2.5">
            <Reel innerRef={left} fill={44} />
            <Reel innerRef={right} fill={30} />
          </div>
          <div className="hidden sm:block"><VuMeter read={() => player.levelDb()} label="Playback" size="sm" testId="studio-deck-vu" /></div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-56">
              <h2 className="bo-scribble inline-block max-w-full truncate px-2 text-lg leading-7" data-testid="studio-deck-name">{template.name}</h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--bo-soft)]">{template.description}</p>
              {state?.error && <p role="alert" className="mt-1 text-xs text-rose-300">{state.error}</p>}
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
              <button type="button" onClick={state && !state.error ? onStop : onPlay} aria-pressed={playing} disabled={!template.playable} className="bo-key flex h-10 items-center gap-2 rounded-md px-4 text-sm disabled:opacity-40" data-testid="studio-deck-play">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : playing ? <Square className="h-3.5 w-3.5 fill-current" aria-hidden /> : <Play className="h-4 w-4 fill-current" aria-hidden />}
                {loading ? 'Loading' : playing ? 'Stop' : 'Listen'}
              </button>
              <button type="button" onClick={onOpen} disabled={opening} className="flex h-10 items-center gap-2 rounded-md bg-[var(--bo-amber)] px-4 text-sm font-semibold text-[var(--bo-cream-ink)] hover:brightness-110 disabled:opacity-60" data-testid="studio-deck-open">
                {opening && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Open it
              </button>
            </div>
          </div>
          <div className="bo-well flex gap-2 rounded-lg p-2">
            <div className="hidden w-24 flex-shrink-0 flex-col gap-[3px] sm:flex" aria-hidden>
              {map.rows.map((r) => <span key={r.name} className="truncate text-right text-[9px] leading-[9px] text-[var(--bo-muted)]">{r.name}</span>)}
            </div>
            <div className="relative min-w-0 flex-1">
              <SessionMapView map={map} rowHeight={9} gap={3} className="block w-full" />
              <div ref={head} className="absolute -inset-y-1 w-px bg-[var(--bo-amber)] shadow-[0_0_8px_var(--bo-amber-glow)]" style={{ left: 0 }} />
            </div>
          </div>
          <div className="flex items-baseline gap-3 text-[11px] text-[var(--bo-muted)]">
            <span className="bo-led text-sm"><span ref={time}>0:00</span> <span className="opacity-60">/ {clock(seconds)}</span></span>
            <span>{template.bpm} BPM</span>
            <span>{map.rows.length} tracks</span>
            <span>{map.bars} bars</span>
          </div>
        </div>
      </div>
    </section>
  );
}
