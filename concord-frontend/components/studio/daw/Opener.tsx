'use client';

import { useGuest } from '@/lib/guest';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Disc3, Loader2, Clock, Play, Plus, Split, Square, Trash2 } from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { showToast } from '@/components/common/Toasts';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import type { DAWProject } from '@/lib/daw/types';
import type { PcmAudio } from '@/lib/daw/render';
import { STUDIO_TEMPLATES, TEMPLATE_GROUPS, buildTemplate, openTemplate, type StudioTemplate, type TemplateGroup } from '@/lib/daw/templates';
import { sessionMap } from '@/lib/daw/session-map';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { DEMO_SONG, openDemoSong } from '@/lib/daw/demo-song';
import { effectAudio } from '@/lib/daw/sounds/effects';
import { GROOVE_PARTS } from '@/lib/daw/sounds/parts';
import { RECORDED } from '@/lib/daw/sounds/recorded';
import { PreviewPlayer, previewKey } from '@/lib/daw/sounds/preview';
import { studioTransport } from '@/lib/daw/studio-api';
import type { ProjectRecord } from '@/lib/daw/persistence';
import { SessionMapView } from './opener/SessionMapView';
import { TapeDeck } from './opener/TapeDeck';

export interface OpenerProps {
  onOpenProject: (id: string) => void;
  onNew: (p: DAWProject, audio: Map<string, PcmAudio>, showBreakdown?: string) => void;
  /** Start a session around a finished song and split it into stems. */
  onBreakdown?: (file: File) => void;
  opening: string | null;
}

type Shelf = 'all' | TemplateGroup;
const SHELVES: Array<{ id: Shelf; label: string }> = [{ id: 'all', label: 'Everything' }, ...TEMPLATE_GROUPS.filter((g) => g.id !== 'blank')];
const MAPS = new Map(STUDIO_TEMPLATES.map((t) => [t.id, sessionMap(t.build(), t.sounds)]));
const RECENT_SHOWN = 6;

/** A session with its recorded effects, or without them when it uses none. */
async function bring(t: StudioTemplate) {
  if (!t.sounds?.length) return { project: buildTemplate(t.id), audio: new Map<string, PcmAudio>(), missing: [] as string[] };
  const { ctx } = getStudioEngine();
  return openTemplate(t.id, ctx.sampleRate, (id) => effectAudio(ctx, id));
}

export function Opener({ onOpenProject, onNew, onBreakdown, opening }: OpenerProps) {
  const songRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();
  const [recent, setRecent] = useState<ProjectRecord[] | null>(null);
  const [error, setError] = useState(false);
  const [everything, setEverything] = useState(false);
  const [shelf, setShelf] = useState<Shelf>('all');
  const [onDeck, setOnDeck] = useState(STUDIO_TEMPLATES[0].id);
  const [starting, setStarting] = useState<string | null>(null);
  const guest = useGuest();
  const [player] = useState(() => new PreviewPlayer(getStudioEngine));
  const heard = useSyncExternalStore(player.subscribe, player.snapshot, () => null);
  useEffect(() => () => player.dispose(), [player]);

  useEffect(() => {
    let alive = true;
    studioTransport.list()
      .then((l) => { if (alive) setRecent([...l].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))); })
      .catch(() => { if (alive) { setRecent([]); setError(true); } });
    return () => { alive = false; };
  }, []);

  const deck = STUDIO_TEMPLATES.find((t) => t.id === onDeck) || STUDIO_TEMPLATES[0];
  const stateOf = (t: StudioTemplate) => (heard?.key === previewKey({ kind: 'session', id: t.id }) ? heard : null);

  // A second listen reuses the first one's sounds.
  const brought = useRef(new Map<string, ReturnType<typeof bring>>());
  const listen = useCallback((t: StudioTemplate) => {
    setOnDeck(t.id);
    void player.play({ kind: 'session', id: t.id }, async () => {
      const kept = brought.current.get(t.id) || bring(t);
      brought.current.set(t.id, kept);
      const s = await kept;
      if (s.missing.length) brought.current.delete(t.id); // try those again next time
      return { ...s, fromBeat: (t.from || 0) * 4 };
    });
  }, [player]);

  const start = useCallback(async (t: StudioTemplate) => {
    player.stop();
    setStarting(t.id);
    try {
      const s = await bring(t);
      if (s.missing.length) showToast('warning', `${s.missing.length} sound${s.missing.length > 1 ? 's' : ''} didn't load: ${s.missing.join(', ')}. The rest of the session is here.`);
      onNew(s.project, s.audio);
    } finally {
      setStarting(null);
    }
  }, [onNew, player]);

  const openSong = async () => {
    player.stop();
    setStarting(DEMO_SONG.id);
    try {
      const s = await openDemoSong(getStudioEngine().ctx);
      onNew(s.project, s.audio, DEMO_SONG.id);
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'The song did not load.');
    } finally {
      setStarting(null);
    }
  };

  const remove = async (id: string) => {
    try {
      await studioTransport.delete(id);
      setRecent((rows) => (rows || []).filter((r) => r.id !== id));
      setError(false);
    } catch {
      setError(true);
    }
  };

  const shown = useMemo(() => STUDIO_TEMPLATES.filter((t) => t.group !== 'blank' && (shelf === 'all' || t.group === shelf)), [shelf]);
  const blank = STUDIO_TEMPLATES[STUDIO_TEMPLATES.length - 1];
  const rows = recent || [];
  const hasWork = rows.length > 0;

  const sessions = (
    <section aria-label="Your sessions" className="mb-6">
      <h2 className="bo-engrave mb-2 text-base">{hasWork ? 'Pick up where you left off' : 'Your sessions'}</h2>
      {recent === null ? (
        <div className="flex items-center gap-2 text-xs text-zinc-500" role="status"><Loader2 className="h-3 w-3 animate-spin" /> Loading your sessions…</div>
      ) : !hasWork ? (
        <p className="text-xs text-zinc-400">{guest ? 'Everything here works without an account. Sign up when you want to keep a session.' : error ? 'Could not reach your projects right now. New work is still kept on this device and saved when you are back online.' : 'No sessions yet. Start one above.'}</p>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.slice(0, everything ? undefined : RECENT_SHOWN).map((r) => (
              <li key={r.id} className="bo-metal flex items-center rounded-lg border">
                <button onClick={() => onOpenProject(r.id)} disabled={!!opening} className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2.5 text-left disabled:opacity-60" data-testid="studio-recent">
                  <span className="bo-scribble truncate px-1.5 text-sm leading-5">{r.name}</span>
                  <span className="flex flex-shrink-0 items-center gap-1 text-[11px] text-zinc-400">
                    {opening === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clock className="h-3 w-3" />}
                    {new Date(r.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </span>
                </button>
                <StickyDeleteConfirm onConfirm={() => void remove(r.id)} armLabel={<Trash2 className="h-3.5 w-3.5" aria-hidden />} armAriaLabel={`Delete ${r.name}`} confirmAriaLabel={`Confirm delete ${r.name}`} className="mr-1 flex h-9 shrink-0 items-center px-2 text-xs text-[var(--bo-muted)] hover:text-rose-300" />
              </li>
            ))}
          </ul>
          {rows.length > RECENT_SHOWN && (
            <button type="button" onClick={() => setEverything((v) => !v)} className="mt-2 text-xs text-[var(--bo-amber)] hover:underline" data-testid="studio-recent-more">{everything ? 'Show fewer' : `Show all ${rows.length}`}</button>
          )}
        </>
      )}
    </section>
  );

  return (
    <div className="h-full overflow-y-auto" data-testid="studio-opener">
      <div className="mx-auto max-w-7xl px-3 py-4 sm:px-5 sm:py-5">
        <header className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <div className="min-w-0">
            <p className="bo-engrave text-sm">The Booth</p>
            <h1 className="font-vault text-2xl leading-tight text-zinc-100 sm:text-3xl" data-testid="studio-greeting">
              What are we making{user?.username ? `, ${user.username}` : ''}
            </h1>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-[var(--bo-muted)]">Songs, scores, voices and sound for anything. {RECORDED.length} recorded instruments, {GROOVE_PARTS.length} ready-made parts and hundreds of sound effects, all free to use in what you make.</p>
        </header>

        <div className="mb-6">
          <TapeDeck template={deck} map={MAPS.get(deck.id)!} player={player} state={stateOf(deck)} opening={starting === deck.id} onPlay={() => listen(deck)} onStop={() => player.stop()} onOpen={() => void start(deck)} />
        </div>

        {hasWork && sessions}

        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="bo-engrave text-base">Start a session</h2>
          <div className="flex min-w-0 max-w-full gap-1.5 overflow-x-auto sm:flex-wrap" role="group" aria-label="Kind of session">
            {SHELVES.map((g) => (
              <button key={g.id} type="button" aria-pressed={shelf === g.id} onClick={() => setShelf(g.id)} className="bo-chip flex-shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px]" data-testid={`studio-shelf-${g.id}`}>{g.label}</button>
            ))}
          </div>
        </div>
        <div className="mb-3 grid gap-3 md:grid-cols-3">
          <button type="button" onClick={() => void start(blank)} className="bo-crate flex items-center gap-3 rounded-lg px-3 py-3 text-left" data-testid={`studio-template-${blank.id}`}>
            <Plus className="h-5 w-5 flex-shrink-0 text-[var(--bo-amber)]" aria-hidden />
            <span className="min-w-0"><span className="block text-sm font-medium text-[var(--bo-text)]">{blank.name}</span><span className="block text-[11px] leading-relaxed text-[var(--bo-soft)]">{blank.description}</span></span>
          </button>
          {onBreakdown && (
            <button type="button" onClick={() => songRef.current?.click()} className="bo-crate flex items-center gap-3 rounded-lg px-3 py-3 text-left" data-testid="studio-breakdown">
              <Split className="h-5 w-5 flex-shrink-0 text-[var(--bo-amber)]" aria-hidden />
              <span className="min-w-0"><span className="block text-sm font-medium text-[var(--bo-text)]">Break down a song</span><span className="block text-[11px] leading-relaxed text-[var(--bo-soft)]">Drop in a finished track. Get its vocals, drums, bass and music apart, with the tempo, key, sections and chords.</span></span>
            </button>
          )}
          <button type="button" onClick={() => void openSong()} disabled={!!starting} className="bo-crate flex items-center gap-3 rounded-lg px-3 py-3 text-left disabled:opacity-60" data-testid="studio-demo-song">
            {starting === DEMO_SONG.id ? <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin text-[var(--bo-amber)]" aria-hidden /> : <Disc3 className="h-5 w-5 flex-shrink-0 text-[var(--bo-amber)]" aria-hidden />}
            <span className="min-w-0"><span className="block text-sm font-medium text-[var(--bo-text)]">See a real song taken apart</span><span className="block text-[11px] leading-relaxed text-[var(--bo-soft)]">{starting === DEMO_SONG.id ? 'Bringing in the parts…' : `“${DEMO_SONG.title}” by ${DEMO_SONG.by}. Solo the voice, lift a loop, play its chords.`}</span></span>
          </button>
        </div>
        <input
          ref={songRef}
          type="file"
          accept="audio/*,.wav,.mp3,.flac,.m4a,.aac,.ogg,.aif,.aiff"
          className="hidden"
          aria-label="Choose a song to break down"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && onBreakdown) { player.stop(); onBreakdown(f); } }}
        />
        <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((t) => {
            const state = stateOf(t);
            const on = !!state && !state.error;
            return (
              <div key={t.id} className={cn('bo-crate flex flex-col rounded-lg', onDeck === t.id && 'border-[var(--bo-amber)]/50')} data-testid={`studio-card-${t.id}`}>
                <div className="flex items-start gap-2 px-3 pt-3">
                  <button type="button" onClick={() => (on ? player.stop() : listen(t))} aria-label={on ? `Stop ${t.name}` : `Listen to ${t.name}`} aria-pressed={on} className="bo-play flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full" data-testid={`studio-listen-${t.id}`}>
                    {state?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : on ? <Square className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5 translate-x-px" aria-hidden />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-medium text-[var(--bo-text)]">{t.name}</h3>
                    <p className="bo-led text-[10px]">{t.bpm} BPM</p>
                  </div>
                </div>
                <div className="mx-3 my-2.5 flex h-[58px] flex-col justify-center overflow-hidden rounded bg-black/30 px-1.5"><SessionMapView map={MAPS.get(t.id)!} rowHeight={3.4} gap={1.4} className="block w-full" /></div>
                <p className="flex-1 px-3 text-[11px] leading-relaxed text-[var(--bo-soft)]">{t.description}</p>
                <button type="button" onClick={() => void start(t)} disabled={!!starting} className="mt-2.5 flex h-9 items-center justify-center gap-1.5 border-t border-[var(--bo-edge)] text-xs text-[var(--bo-amber)] hover:bg-white/5 disabled:opacity-60" aria-label={`Open ${t.name}`} data-testid={`studio-template-${t.id}`}>
                  {starting === t.id ? <><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Opening</> : 'Open'}
                </button>
              </div>
            );
          })}
        </div>

        {!hasWork && sessions}
      </div>
    </div>
  );
}
