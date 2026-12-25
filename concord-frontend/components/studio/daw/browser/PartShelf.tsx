'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { GROOVE_SETS, type GrooveSet } from '@/lib/daw/sounds/grooves';
import { GROOVE_PARTS, PART_LABELS, partsOf, type GroovePart, type PartKind } from '@/lib/daw/sounds/parts';
import { instrumentName } from '@/lib/daw/track-naming';
import { CrateHead, Nothing, PlayKey, rowGrid, SoundRow, type ShelfProps } from './rows';

const KINDS: PartKind[] = ['drums', 'drums2', 'bass', 'keys', 'lead'];
export const matchesStyle = (set: GrooveSet, words: string[], extra = ''): boolean => {
  const text = `${set.name} ${set.tags.join(' ')} ${set.about} ${set.bpm} ${extra}`.toLowerCase();
  return words.every((w) => text.includes(w));
};

/** Beats, bass lines, chords and melodies as notes, in the song's key and tempo. */
export function PartShelf({ onAddPart, onAddSet, songKey, ...s }: ShelfProps & { onAddPart: (partId: string) => void; onAddSet: (setId: string) => void; songKey: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<PartKind | 'all'>('all');
  const words = s.query.toLowerCase().split(/\s+/).filter(Boolean);
  const set = GROOVE_SETS.find((x) => x.id === open);

  const row = (p: GroovePart, name: string) => (
    <SoundRow
      key={p.id}
      {...s}
      testId="studio-part"
      item={{ kind: 'part', id: p.id }}
      name={name}
      detail={`${p.kind === 'drums2' ? p.set.drums2?.name : PART_LABELS[p.kind]} on ${instrumentName(p.instrumentId, {}) || 'a synth'}`}
      badge={`${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}`}
      title="Click to add it as a new track, or drag it onto a track to play it on that track's sound"
      payload={{ type: 'part', partId: p.id }}
      onAdd={() => onAddPart(p.id)}
    />
  );

  if (set) {
    const parts = partsOf(set);
    return (
      <>
        <CrateHead label={set.name} onBack={() => setOpen(null)} right={<span className="bo-led text-[11px]">{set.bpm} BPM</span>} />
        <div className="flex items-center gap-2 px-2.5 pb-1 pt-2">
          <PlayKey item={{ kind: 'set', id: set.id }} name={`all of ${set.name}`} preview={s.preview} onPreview={s.onPreview} size="lg" />
          <p className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--bo-soft)]">{set.about}</p>
        </div>
        <div className="px-2.5 pb-1.5 pt-1">
          <button type="button" onClick={() => onAddSet(set.id)} className="bo-key flex h-8 w-full items-center justify-center gap-1.5 rounded text-[11px]" data-testid="studio-add-set">
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add all {parts.length} parts
          </button>
        </div>
        <div className={rowGrid(s.wide)}>{parts.map((p) => row(p, p.kind === 'drums2' ? set.drums2!.name : PART_LABELS[p.kind]))}</div>
      </>
    );
  }

  const flat = kind !== 'all' || s.onlyStarred;
  const parts = flat ? GROOVE_PARTS.filter((p) => (kind === 'all' || p.kind === kind) && matchesStyle(p.set, words, `${p.name} ${instrumentName(p.instrumentId, {})}`) && (!s.onlyStarred || s.starred.has(`part:${p.id}`))) : [];
  const sets = flat ? [] : GROOVE_SETS.filter((x) => matchesStyle(x, words));
  return (
    <>
      <div className="flex flex-wrap gap-1 px-2 pt-2" role="group" aria-label="Kind of part">
        {(['all', ...KINDS] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k} className="bo-chip rounded-full px-2 py-0.5 text-[10px]" data-testid="studio-part-kind">{k === 'all' ? 'Styles' : PART_LABELS[k]}</button>
        ))}
      </div>
      {flat ? (
        parts.length ? <div className={rowGrid(s.wide)}>{parts.map((p) => row(p, p.set.name))}</div> : <Nothing>{s.onlyStarred ? 'No starred parts yet. Tap the star beside a part to keep it here.' : 'No part matches that.'}</Nothing>
      ) : sets.length ? (
        <div className={cn('grid gap-1.5 p-1.5', s.wide && 'sm:grid-cols-2')}>
          {sets.map((x) => (
            <div key={x.id} className="bo-crate flex items-center gap-2 rounded-md py-1.5 pl-1.5 pr-2.5" data-testid="studio-style">
              <PlayKey item={{ kind: 'set', id: x.id }} name={x.name} preview={s.preview} onPreview={s.onPreview} />
              <button type="button" onClick={() => setOpen(x.id)} className="min-w-0 flex-1 text-left" data-testid="studio-style-open">
                <span className="flex items-baseline justify-between gap-2"><span className="truncate text-xs text-[var(--bo-text)]">{x.name}</span><span className="bo-led text-[10px]">{x.bpm}</span></span>
                <span className="block truncate text-[10px] capitalize text-[var(--bo-muted)]">{x.tags.slice(0, 3).join(' · ')}</span>
              </button>
            </div>
          ))}
        </div>
      ) : <Nothing>No style matches that. Try a mood or a genre: dark, live band, trap, film.</Nothing>}
      <p className="px-3 pb-3 pt-1 text-[10px] leading-relaxed text-[var(--bo-muted)]">Every part is real notes in your song&apos;s key ({songKey}) and tempo. Change any note, or put it on another sound.</p>
    </>
  );
}
