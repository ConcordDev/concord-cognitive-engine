'use client';

/**
 * Lyrics pad for the Write room. Write: one sheet saved with the song, where
 * a line like [Verse] starts a part. Follow: while the song plays, the words
 * for the section under the playhead, big enough to sing from.
 */

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import {
  LYRICS_MAX_CHARS,
  blockForSection,
  lineCount,
  parseLyrics,
  sectionAt,
  withSectionHeadings,
  type SectionMark,
} from '@/lib/daw/lyrics';

export const FOLLOW_POLL_MS = 200;

type Mode = 'write' | 'follow';

export function LyricsPad({ lyrics, sections, onChange, getBeat = () => getStudioEngine().getBeat() }: {
  lyrics: string;
  sections: SectionMark[];
  onChange: (text: string) => void;
  /** Where the playhead is, in beats. */
  getBeat?: () => number;
}) {
  const [mode, setMode] = useState<Mode>('write');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const blocks = useMemo(() => parseLyrics(lyrics), [lyrics]);
  const ordered = useMemo(() => [...sections].sort((a, b) => a.timeBeats - b.timeBeats), [sections]);

  useEffect(() => {
    if (mode !== 'follow') return;
    const tick = () => {
      const beat = Number(getBeat()) || 0;
      setCurrentId(sectionAt(ordered, Math.max(0, beat))?.id ?? null);
    };
    tick();
    const t = setInterval(tick, FOLLOW_POLL_MS);
    return () => clearInterval(t);
  }, [mode, ordered, getBeat]);

  const current = ordered.find((s) => s.id === currentId) ?? null;
  const next = current ? ordered[ordered.indexOf(current) + 1] ?? null : ordered[0] ?? null;
  const block = current ? blockForSection(blocks, current.name) : null;
  const lines = lineCount(lyrics);
  const missingHeadings = withSectionHeadings(lyrics, ordered) !== lyrics;

  return (
    <section className="bo-metal rounded-lg border p-2.5" data-testid="booth-lyrics">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="bo-engrave text-sm">Lyrics</span>
        <span className="ml-auto flex overflow-hidden rounded border border-white/10" role="group" aria-label="Lyrics view">
          {(['write', 'follow'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={cn('h-6 px-2 text-[11px]', mode === m ? 'bg-white/10 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100')}
              data-testid={`booth-lyrics-${m}`}
            >
              {m === 'write' ? 'Write' : 'Follow'}
            </button>
          ))}
        </span>
      </div>

      {mode === 'write' ? (
        <>
          <textarea
            value={lyrics}
            onChange={(e) => onChange(e.target.value)}
            rows={10}
            maxLength={LYRICS_MAX_CHARS}
            spellCheck
            aria-label="Lyrics"
            placeholder={'Write your lyrics here. Start a part with a line like [Verse] or [Chorus] and Follow shows it while that section plays.'}
            className="w-full resize-y rounded bg-black/40 p-2 font-mono text-xs leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 focus:ring-1 focus:ring-white/20"
            data-testid="booth-lyrics-text"
          />
          <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500">
            <span data-testid="booth-lyrics-count">{lines === 1 ? '1 line' : `${lines} lines`}</span>
            <button
              type="button"
              onClick={() => onChange(withSectionHeadings(lyrics, ordered))}
              disabled={!missingHeadings}
              className="ml-auto rounded px-1.5 py-0.5 text-zinc-300 underline-offset-2 hover:underline disabled:no-underline disabled:opacity-40"
              title={ordered.length ? "Add a [heading] for each song section the lyrics don't have yet" : 'Mark song sections first'}
              data-testid="booth-lyrics-headings"
            >
              Add section headings
            </button>
          </div>
        </>
      ) : (
        <div className="min-h-[9rem]" aria-live="polite" data-testid="booth-lyrics-follow-view">
          {!ordered.length ? (
            <>
              <p className="mb-1.5 text-[11px] text-zinc-500">Mark song sections to follow along part by part. Here's the whole sheet:</p>
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-100">{lyrics.trim() || 'No lyrics yet.'}</pre>
            </>
          ) : (
            <>
              <div className="bo-scribble mb-1 inline-block px-1 text-xs" data-testid="booth-lyrics-section">
                {current ? current.name : 'Before the first section'}
              </div>
              {current && block && block.lines.length > 0 ? (
                <div className="space-y-0.5 text-base leading-snug text-zinc-100" data-testid="booth-lyrics-lines">
                  {block.lines.map((l, i) => <p key={i} className={cn(!l.trim() && 'h-2')}>{l}</p>)}
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500" data-testid="booth-lyrics-empty">
                  {current ? `No [${current.name}] part in the lyrics yet.` : 'The words show here once the playhead reaches a section.'}
                </p>
              )}
              {next && <p className="mt-2 text-[11px] text-zinc-500" data-testid="booth-lyrics-next">Next: {next.name}</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
