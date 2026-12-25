'use client';

/**
 * A split song, laid open: its sections, its four parts and its chords on one
 * time line, with the pieces ready to lift out. Everything drawn here was read
 * from the song by the server; what couldn't be read says so.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Download, Drum, Grid2x2, Guitar, Loader2, Mic2, Music, Piano, Play, Plus, Repeat, Square, Volume2, VolumeX, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { showToast } from '@/components/common/Toasts';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { computePeaks } from '@/lib/daw/project';
import { hear, stopHearing } from '@/lib/daw/hear';
import {
  barSeconds, barTime, bassTrack, beatAt, canMp3, chopPads, chordTrack, countedAt, cut, drumPads, linedUp, loopChords, loopTrack, melodyTrack, musicTrack, otherCount, plainChord,
  PART_LABEL, PIECE_LABEL, savePcm, songClip, soundingAt, type FileKind, type Made, type Part, type SongBreakdown,
} from '@/lib/daw/song-breakdown';
import type { DAWProject } from '@/lib/daw/types';
import { DEFAULT_SECTION_COLOUR, SECTION_COLOURS } from '../booth/sectionColours';
import { useFrame, useTransportState } from './engine-hooks';

const PARTS: Part[] = ['vocals', 'drums', 'bass', 'other'];
const PART_COLOUR: Record<Part, string> = { vocals: '#ff8a7a', drums: '#66c6ff', bass: '#ffb23e', other: '#8fd98a' };
const PART_ICON = { vocals: Mic2, drums: Drum, bass: Guitar, other: Piano };
export const sectionColour = (kind: string): string => SECTION_COLOURS[kind === 'Hook' ? 'Chorus' : kind === 'Break' ? 'Bridge' : kind] || DEFAULT_SECTION_COLOUR;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function Wave({ peaks, colour }: { peaks: number[]; colour: string }) {
  const d = useMemo(() => {
    const top = Math.max(0.05, ...peaks);
    const y = (v: number) => Math.max(0.4, (v / top) * 47);
    return `M0,${50 - y(peaks[0] || 0)} ${peaks.map((v, i) => `L${i},${(50 - y(v)).toFixed(1)}`).join(' ')} ${[...peaks].reverse().map((v, i) => `L${peaks.length - 1 - i},${(50 + y(v)).toFixed(1)}`).join(' ')}Z`;
  }, [peaks]);
  return <svg viewBox={`0 0 ${Math.max(1, peaks.length - 1)} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden><path d={d} fill={colour} opacity={0.85} /></svg>;
}

function Save({ id, kind, label, busy, pct, onSave }: { id: string; kind: FileKind; label: string; busy: string | null; pct: number; onSave: () => void }) {
  return (
    <button type="button" onClick={onSave} disabled={!!busy} aria-label={label} title={label} className="bo-key flex h-7 items-center gap-1 rounded px-2 text-[11px] disabled:opacity-50" data-testid={`anatomy-save-${id}`}>
      {busy === id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Download className="h-3 w-3" aria-hidden />}{busy === id && pct > 0 ? `${pct}%` : kind.toUpperCase()}
    </button>
  );
}

function Make({ id, label, about, icon, children, ready, done, onMake }: { id: string; label: string; about: string; icon: ReactNode; children?: ReactNode; ready: boolean; done: boolean; onMake: () => void }) {
  return (
    <div className={cn('bo-crate flex flex-col gap-2 rounded-lg p-3', !ready && 'opacity-50')} data-testid={`anatomy-make-${id}`}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-[var(--bo-amber)]" aria-hidden>{icon}</span>
        <div className="min-w-0 flex-1"><h4 className="text-[13px] font-medium text-[var(--bo-text)]">{label}</h4><p className="text-[11px] leading-snug text-[var(--bo-muted)]">{about}</p></div>
      </div>
      {children}
      <button type="button" disabled={!ready} onClick={onMake} className="bo-key mt-auto flex h-8 items-center justify-center gap-1.5 rounded text-xs disabled:cursor-not-allowed" data-testid={`anatomy-add-${id}`}>
        {done ? <><Check className="h-3.5 w-3.5" aria-hidden /> Added. Add another</> : <><Plus className="h-3.5 w-3.5" aria-hidden /> Put on a track</>}
      </button>
    </div>
  );
}

export interface SongBreakdownPanelProps {
  project: DAWProject;
  breakdown: SongBreakdown;
  name: string;
  onEdit: (fn: (p: DAWProject) => DAWProject) => void;
  /** Show the new track in the session. */
  onMade: (made: Made) => void;
  /** Take on the song's tempo and key, and put its bars on the session's bars. */
  onLineUp: (b: SongBreakdown) => void;
  onPlay: () => void;
  onStop: () => void;
  onClose: () => void;
}

export function SongBreakdownPanel({ project, breakdown: asRead, name, onEdit, onMade, onLineUp, onPlay, onStop, onClose }: SongBreakdownPanelProps) {
  const engine = getStudioEngine();
  const [times, setTimes] = useState(1);
  const b = useMemo(() => countedAt(asRead, times), [asRead, times]);
  const other = otherCount(asRead);
  const { state } = useTransportState();
  const playing = state !== 'stopped';
  const [busy, setBusy] = useState<string | null>(null);
  const [pct100, setPct100] = useState(0);
  const [made, setMade] = useState<Record<string, boolean>>({});
  const [hearing, setHearing] = useState<string | null>(null);
  const [chopPart, setChopPart] = useState<Part>(() => (b.loops.some((l) => l.part === 'other') ? 'other' : b.loops[0]?.part || 'other'));
  const head = useRef<HTMLDivElement>(null);
  const nowText = useRef<HTMLSpanElement>(null);
  const nowTime = useRef<HTMLSpanElement>(null);
  const nowPart = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const parts = PARTS.filter((p) => b.stems[p]);
  const audio = engine.audioMap();
  // Drawn once per opening: the stems don't change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const waves = useMemo(() => Object.fromEntries(PARTS.map((p) => { const a = audio.get(b.stems[p]); return [p, a ? computePeaks(a.channels, 700) : []]; })) as Record<Part, number[]>, [b]);
  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / b.seconds) * 100))}%`;
  const inSong = !!songClip(project, b);
  const loop = useMemo(() => loopChords(b), [b]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    box.current?.focus();
    return () => { window.removeEventListener('keydown', k); stopHearing(); };
  }, [onClose]);

  // Where the session's zero falls in the song, so the needle follows the real transport.
  const zero = beatAt(project, b, 0);
  const perBeat = (beatAt(project, b, 1) - zero) || 1;
  useFrame(() => {
    const s = (engine.getBeat() - zero) / perBeat;
    const inside = s >= 0 && s <= b.seconds;
    if (head.current) { head.current.style.left = pct(s); head.current.style.opacity = inside ? '1' : '0'; }
    const at = soundingAt(b, s);
    if (nowText.current) nowText.current.textContent = (inside && at.chord?.name) || '–';
    if (nowPart.current) nowPart.current.textContent = (inside && at.section?.name) || '–';
    if (nowTime.current) nowTime.current.textContent = clock(Math.max(0, Math.min(b.seconds, s)));
  });

  const goTo = (seconds: number, play = false) => {
    stopHearing();
    engine.seek(Math.max(0, beatAt(project, b, seconds)));
    if (play && !playing) onPlay();
  };

  const trackOf = (part: Part) => project.tracks.find((t) => t.clips.some((c) => c.audioBufferId === b.stems[part]) && t.type === 'audio');
  const toggle = (part: Part, what: 'mute' | 'solo') => {
    const t = trackOf(part);
    if (t) onEdit((p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, [what]: !x[what] } : x)) }));
  };

  const listen = (id: string, part: Part, from: number, to: number) => {
    if (hearing === id) { stopHearing(); return; }
    const pcm = engine.audioMap().get(b.stems[part]);
    if (!pcm) { showToast('info', `The ${PART_LABEL[part].toLowerCase()} are still loading.`); return; }
    if (engine.transportState !== 'stopped') onStop();
    void engine.resume();
    hear(engine.ctx, cut(pcm, from, to), () => setHearing((h) => (h === id ? null : h)));
    setHearing(id);
  };

  const make = (id: string, label: string, build: (p: DAWProject) => Made | null, instead?: Part) => {
    const first = build(project);
    if (!first) { showToast('info', `There isn't enough in this song to make ${label.toLowerCase()}.`); return; }
    // A part played over itself only gets louder, so the one being replaced steps aside.
    const aside = instead ? trackOf(instead)?.id : undefined;
    onEdit((p) => ({ ...p, tracks: [...p.tracks.map((t) => (t.id === aside ? { ...t, mute: true, solo: false } : t)), first.project.tracks[first.project.tracks.length - 1]] }));
    setMade((m) => ({ ...m, [id]: true }));
    onMade(first);
    showToast('success', aside && instead ? `${label} added on a new track. The original ${PART_LABEL[instead].toLowerCase()} track is muted so you hear it. Unmute it to layer the two.` : `${label} added on a new track.`);
  };

  const save = async (id: string, list: Part[], kind: FileKind, range?: { from: number; to: number; tag: string }) => {
    if (busy) return;
    const items = list.flatMap((p) => { const pcm = engine.audioMap().get(b.stems[p]); return pcm ? [{ pcm: range ? cut(pcm, range.from, range.to) : pcm, name: `${name} - ${PART_LABEL[p]}${range ? ` ${range.tag}` : ''}` }] : []; });
    if (items.length < list.length) { showToast('info', 'Some parts are still loading. Try again in a moment.'); return; }
    if (kind === 'mp3' && !items.every((i) => canMp3(i.pcm))) { showToast('info', 'MP3 needs a 44.1 or 48 kHz song. Take the WAV instead.'); return; }
    setPct100(0);
    setBusy(id);
    try { await savePcm(items, kind, `${name} - parts`, (f) => setPct100(Math.floor(f * 100))); } catch (e) { showToast('error', `Not saved: ${e instanceof Error ? e.message : 'the file could not be made'}`); } finally { setBusy(null); }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${name}, broken down`} className="bo-metal flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-xl border outline-none sm:rounded-xl" data-testid="song-anatomy">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--bo-edge)] px-3 py-2.5 sm:px-4">
          <h2 className="bo-scribble min-w-0 max-w-[60vw] truncate px-2 text-base leading-7 sm:max-w-xs">{name}</h2>
          <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--bo-muted)]" data-testid="anatomy-facts">
            {b.grid && <div className="flex items-baseline gap-1"><dd className="bo-led text-sm">{b.grid.bpm}</dd><dt>BPM</dt></div>}
            {b.grid && other && <button type="button" aria-pressed={times !== 1} onClick={() => setTimes((t) => (t === 1 ? other : 1))} className="bo-chip rounded-full px-2 py-0.5 text-[11px]" title="The same music, counted in shorter or longer bars" data-testid="anatomy-count">Count at {countedAt(asRead, times === 1 ? other : 1).grid?.bpm}</button>}
            {b.key && <div className="flex items-baseline gap-1"><dd className="bo-led text-sm">{b.key.name}</dd><dt>{b.key.scale}</dt></div>}
            {b.grid && <div className="flex items-baseline gap-1"><dd className="bo-led text-sm">{b.grid.bars}</dd><dt>bars</dt></div>}
            <div className="flex items-baseline gap-1"><dd className="bo-led text-sm">{clock(b.seconds)}</dd><dt className="sr-only">long</dt></div>
          </dl>
          <button type="button" onClick={onClose} aria-label="Close the breakdown" className="ml-auto rounded p-1.5 text-[var(--bo-muted)] hover:bg-white/10 hover:text-white"><X className="h-4 w-4" aria-hidden /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={playing ? onStop : onPlay} disabled={!inSong} className="bo-play flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-40" aria-label={playing ? 'Stop' : 'Play the song'} data-testid="anatomy-play">
              {playing ? <Square className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4 translate-x-px" aria-hidden />}
            </button>
            <div className="bo-well flex items-center gap-4 rounded px-3 py-1.5 font-mono text-[11px] text-[var(--bo-muted)]" aria-hidden>
              <span className="w-9"><span ref={nowTime} className="bo-led text-sm">0:00</span></span>
              {b.sections.length > 0 && <span className="w-20 truncate"><span ref={nowPart} className="bo-led text-sm">–</span></span>}
              {b.chords.length > 0 && <span className="w-14"><span ref={nowText} className="bo-led text-sm">–</span></span>}
            </div>
            {loop.length > 0 && <p className="text-[11px] text-[var(--bo-muted)]" data-testid="anatomy-loop">Chords go round <span className="text-[var(--bo-soft)]">{loop.join('  ·  ')}</span></p>}
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--bo-muted)]">All parts</span>
              <Save id="all-wav" kind="wav" label="Download every part as WAV in one zip" busy={busy} pct={pct100} onSave={() => void save('all-wav', parts, 'wav')} />
              <Save id="all-mp3" kind="mp3" label="Download every part as MP3 in one zip" busy={busy} pct={pct100} onSave={() => void save('all-mp3', parts, 'mp3')} />
            </div>
          </div>

          {b.grid && inSong && !linedUp(project, b) && (
            <div className="bo-well mb-3 flex flex-wrap items-center gap-2 rounded px-3 py-2 text-xs text-[var(--bo-soft)]" data-testid="anatomy-lineup">
              <span className="min-w-0 flex-1">This session isn&apos;t on the song&apos;s {b.grid.bpm} BPM grid, so new parts may not sit with its bars.</span>
              <button type="button" onClick={() => onLineUp(b)} className="bo-key h-7 rounded px-2.5 text-[11px]">Match the song</button>
            </div>
          )}

          {!b.grid && <p className="bo-well mb-3 rounded px-3 py-2 text-xs text-[var(--bo-soft)]">This one doesn&apos;t keep a steady beat, so there are no bars, sections or chords to draw. The parts below are still yours to use.</p>}

          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
            <div className="bo-tight flex flex-col gap-1">
              {b.sections.length > 0 && <div className="h-8" />}
              {parts.map((p) => {
                const Icon = PART_ICON[p];
                const t = trackOf(p);
                return (
                  <div key={p} className="flex h-14 flex-col justify-center gap-1">
                    <span className="flex items-center gap-1 text-[11px] text-[var(--bo-soft)]"><Icon className="h-3 w-3" style={{ color: PART_COLOUR[p] }} aria-hidden />{PART_LABEL[p]}</span>
                    <span className="flex gap-1">
                      <button type="button" disabled={!t} aria-pressed={!!t?.solo} onClick={() => toggle(p, 'solo')} className="bo-key h-6 rounded px-1.5 text-[10px] disabled:opacity-40" aria-label={`Hear only the ${PART_LABEL[p].toLowerCase()}`} data-testid={`anatomy-solo-${p}`}>Solo</button>
                      <button type="button" disabled={!t} aria-pressed={!!t?.mute} onClick={() => toggle(p, 'mute')} className="bo-key h-6 rounded px-1 disabled:opacity-40" aria-label={`Mute the ${PART_LABEL[p].toLowerCase()}`} data-testid={`anatomy-mute-${p}`}>{t?.mute ? <VolumeX className="h-3 w-3" aria-hidden /> : <Volume2 className="h-3 w-3" aria-hidden />}</button>
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="bo-tight relative flex min-w-0 flex-col gap-1">
              {b.sections.length > 0 && (
                <div className="relative h-8" role="group" aria-label="Sections">
                  {b.sections.map((s) => (
                    <button key={s.start} type="button" onClick={() => goTo(barTime(b, s.start), true)} style={{ left: pct(barTime(b, s.start)), width: `calc(${pct(barTime(b, s.start + s.length))} - ${pct(barTime(b, s.start))} - 2px)`, backgroundColor: `color-mix(in srgb, ${sectionColour(s.kind)} 26%, #15110e)`, borderColor: sectionColour(s.kind) }} className="absolute inset-y-0 overflow-hidden rounded-sm border-t-2 px-1 text-left text-[11px] leading-tight text-[var(--bo-text)] hover:brightness-125" title={`${s.name}: bars ${s.start + 1} to ${s.start + s.length}`} aria-label={`Play from ${s.name}, bar ${s.start + 1}`} data-testid="anatomy-section">
                      <span className="block truncate">{s.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {parts.map((p) => (
                <button key={p} type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); goTo(((e.clientX - r.left) / Math.max(1, r.width)) * b.seconds); }} className="bo-well relative h-14 w-full overflow-hidden rounded" aria-label={`Move to a point in the ${PART_LABEL[p].toLowerCase()}`} data-testid={`anatomy-lane-${p}`}>
                  {waves[p].length > 0 ? <Wave peaks={waves[p]} colour={PART_COLOUR[p]} /> : <span className="text-[11px] text-[var(--bo-muted)]">Loading</span>}
                </button>
              ))}
              {b.chords.length > 0 && (
                <div className="relative hidden h-6 sm:block" aria-label="Chords" role="group">
                  {b.chords.map((c) => (
                    <button key={c.bar} type="button" onClick={() => goTo(barTime(b, c.bar), true)} style={{ left: pct(barTime(b, c.bar)), width: `calc(${pct(barTime(b, c.bar + c.bars))} - ${pct(barTime(b, c.bar))} - 1px)` , backgroundColor: `hsl(${(c.root * 210) % 360} 38% ${/^(?:m(?!aj)|dim)/.test(c.kind) ? 20 : 27}%)` }} className="absolute inset-y-0 overflow-hidden rounded-sm px-1 text-left text-[10px] leading-6 text-[var(--bo-text)] hover:brightness-150" title={`${c.name}, bar ${Math.floor(c.bar) + 1}`} aria-label={`Play from ${c.name}, bar ${Math.floor(c.bar) + 1}`}>{(c.bars * barSeconds(b)) / b.seconds > 0.024 ? plainChord(c.name) : ''}</button>
                  ))}
                </div>
              )}
              <div ref={head} className="pointer-events-none absolute inset-y-0 w-px bg-[var(--bo-cream)] shadow-[0_0_8px_var(--bo-amber-glow)]" aria-hidden />
            </div>
          </div>

          <h3 className="bo-engrave mb-2 mt-5 text-sm">Lift it out</h3>
          <ul className="grid gap-1.5 sm:grid-cols-2" data-testid="anatomy-parts">
            {parts.map((p) => {
              const l = b.loops.find((x) => x.part === p);
              const from = l ? barTime(b, l.bar) : 0;
              const to = l ? from + l.bars * barSeconds(b) : 0;
              return (
                <li key={p} className="bo-well flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded px-2.5 py-2">
                  <span className="w-14 text-xs font-medium" style={{ color: PART_COLOUR[p] }}>{PART_LABEL[p]}</span>
                  <span className="flex items-center gap-1"><span className="mr-0.5 text-[10px] text-[var(--bo-muted)]">Whole</span><Save id={`${p}-wav`} kind="wav" label={`Download the ${PART_LABEL[p].toLowerCase()} as WAV`} busy={busy} pct={pct100} onSave={() => void save(`${p}-wav`, [p], 'wav')} /><Save id={`${p}-mp3`} kind="mp3" label={`Download the ${PART_LABEL[p].toLowerCase()} as MP3`} busy={busy} pct={pct100} onSave={() => void save(`${p}-mp3`, [p], 'mp3')} /></span>
                  {l && (
                    <span className="flex items-center gap-1">
                      <span className="mr-0.5 text-[10px] text-[var(--bo-muted)]">{l.bars}-bar loop</span>
                      <button type="button" aria-pressed={hearing === `loop-${p}`} onClick={() => listen(`loop-${p}`, p, from, to)} className="bo-key flex h-7 w-7 items-center justify-center rounded" aria-label={hearing === `loop-${p}` ? 'Stop the loop' : `Hear the ${PART_LABEL[p].toLowerCase()} loop`} data-testid={`anatomy-hear-${p}`}>{hearing === `loop-${p}` ? <Square className="h-3 w-3" aria-hidden /> : <Play className="h-3 w-3" aria-hidden />}</button>
                      <button type="button" onClick={() => make(`loop-${p}`, `${PART_LABEL[p]} loop`, (q) => loopTrack(q, b, p, engine.getBeat()))} className="bo-key flex h-7 items-center gap-1 rounded px-2 text-[11px]" aria-label={`Put the ${PART_LABEL[p].toLowerCase()} loop on a track at the playhead`} data-testid={`anatomy-loop-${p}`}><Repeat className="h-3 w-3" aria-hidden />Add</button>
                      <Save id={`${p}-loop`} kind="wav" label={`Download the ${PART_LABEL[p].toLowerCase()} loop as WAV`} busy={busy} pct={pct100} onSave={() => void save(`${p}-loop`, [p], 'wav', { from, to, tag: `loop ${b.grid?.bpm} BPM` })} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          <h3 className="bo-engrave mb-2 mt-5 text-sm">Make something from it</h3>
          <div className="grid gap-2 min-[480px]:grid-cols-2 lg:grid-cols-3">
            <Make id="pads" label="Drum pads" about="One clean hit of each drum, with the pattern they play." icon={<Grid2x2 className="h-4 w-4" />} ready={b.shots.length > 0} done={!!made.pads} onMake={() => make('pads', 'Drum pads', (p) => drumPads(p, b), 'drums')}>
              {b.shots.length > 0 && <div className="flex gap-1.5">{b.shots.map((s) => <button key={s.piece} type="button" aria-pressed={hearing === s.piece} onClick={() => listen(s.piece, 'drums', s.start, s.end)} className="bo-key h-10 flex-1 rounded text-[11px]" data-testid={`anatomy-hit-${s.piece}`}>{PIECE_LABEL[s.piece]}</button>)}</div>}
            </Make>
            <Make id="chops" label="Chop it" about="Eight pads cut from the best loop. Play them back in any order." icon={<Music className="h-4 w-4" />} ready={b.loops.length > 0} done={!!made.chops} onMake={() => make('chops', 'Chops', (p) => chopPads(p, b, chopPart), chopPart)}>
              {b.loops.length > 0 && <div className="flex flex-wrap gap-1.5" role="group" aria-label="Part to chop">{b.loops.map((l) => <button key={l.part} type="button" aria-pressed={chopPart === l.part} onClick={() => setChopPart(l.part)} className="bo-chip rounded-full px-2 py-0.5 text-[11px]">{PART_LABEL[l.part]}</button>)}</div>}
            </Make>
            <Make id="chords" label="Chords on piano" about="Every chord change, written out as notes." icon={<Piano className="h-4 w-4" />} ready={b.chords.length > 0} done={!!made.chords} onMake={() => make('chords', 'Chords', (p) => chordTrack(p, b))} />
            <Make id="bass" label="Bass line" about="The bass as notes, so any instrument can play it." icon={<Guitar className="h-4 w-4" />} ready={b.notes.bass.length > 0} done={!!made.bass} onMake={() => make('bass', 'Bass line', (p) => bassTrack(p, b), 'bass')} />
            <Make id="melody" label="Vocal melody" about="What the voice sings, as notes. Rap reads as speech pitch." icon={<Mic2 className="h-4 w-4" />} ready={b.notes.vocals.length > 0} done={!!made.melody} onMake={() => make('melody', 'Vocal melody', (p) => melodyTrack(p, b))} />
            <Make id="music" label="Music as notes" about="The keys, guitars and synths, transcribed together." icon={<Music className="h-4 w-4" />} ready={b.notes.other.length > 0} done={!!made.music} onMake={() => make('music', 'Music as notes', (p) => musicTrack(p, b), 'other')} />
          </div>
          <p className="mt-4 text-[11px] leading-relaxed text-[var(--bo-muted)]">Read from the audio, so check it by ear. Bars are counted in four. Bring in songs you made or have the right to use.</p>
        </div>
      </div>
    </div>
  );
}
