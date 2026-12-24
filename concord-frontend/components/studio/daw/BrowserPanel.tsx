'use client';

import { useEffect, useMemo, useState } from 'react';
import { AudioLines, Drum, FolderOpen, Maximize2, Minimize2, Music3, Piano, Search, Star, Waves, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DAWProject } from '@/lib/daw/types';
import type { LibraryItem } from '@/lib/daw/studio-api';
import { filterStockSounds, STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import { effectsNow, filterEffects, loadEffects } from '@/lib/daw/sounds/effects';
import { GROOVE_SETS } from '@/lib/daw/sounds/grooves';
import { GROOVE_PARTS } from '@/lib/daw/sounds/parts';
import type { PreviewItem, PreviewState } from '@/lib/daw/sounds/preview';
import { walkRows, type ShelfProps } from './browser/rows';
import { InstrumentShelf, instrumentEntries } from './browser/InstrumentShelf';
import { matchesStyle, PartShelf } from './browser/PartShelf';
import { EffectShelf } from './browser/EffectShelf';
import { HitShelf } from './browser/HitShelf';
import { MineShelf } from './browser/MineShelf';
import { SoundCredits } from './browser/SoundCredits';
import { useStars } from './browser/stars';

export { LibraryRow, placeableItems } from './browser/MineShelf';

/** What a dragged sound carries. */
export interface BrowserPayload {
  type: 'instrument' | 'library' | 'stock' | 'effect' | 'part';
  instrumentId?: string;
  item?: LibraryItem;
  stockId?: string;
  effectId?: string;
  partId?: string;
}

export interface BrowserPanelProps {
  project: DAWProject;
  onAddInstrument: (instrumentId: string) => void;
  onPlaceItem: (item: LibraryItem) => void;
  /** Put a one-shot on the selected audio track at the playhead (or a new track). */
  onPlaceStock: (stockId: string) => void;
  onPlaceEffect: (effectId: string) => void | Promise<void>;
  /** Add a beat, bass line, chords or melody as a new track. */
  onAddPart: (partId: string) => void;
  /** Add every part of a style. */
  onAddSet: (setId: string) => void;
  preview: PreviewState | null;
  /** Hear a sound; null stops it. */
  onPreview: (item: PreviewItem | null) => void;
  onImportFiles: (files: File[]) => void;
  importing: boolean;
}

type Tab = 'instruments' | 'parts' | 'effects' | 'hits' | 'mine';
const TABS: Array<[Tab, string, typeof Piano, string]> = [
  ['instruments', 'Sounds', Piano, 'Instruments, drum kits and synths to play'],
  ['parts', 'Parts', Music3, 'Beats, bass lines, chords and melodies'],
  ['effects', 'Effects', Waves, 'Recorded effects and backgrounds'],
  ['hits', 'Hits', Drum, 'Drum hits, 808s, risers and drops'],
  ['mine', 'Mine', FolderOpen, 'Your own files'],
];
const HINT: Record<Tab, string> = {
  instruments: 'piano, strings, drums…', parts: 'trap, film, 90 bpm…', effects: 'rain, door, crowd…', hits: 'kick, 808, riser…', mine: 'your files…',
};

export function BrowserPanel({ project, onAddInstrument, onPlaceItem, onPlaceStock, onPlaceEffect, onAddPart, onAddSet, preview, onPreview, onImportFiles, importing }: BrowserPanelProps) {
  const [tab, setTab] = useState<Tab>('instruments');
  const [query, setQuery] = useState('');
  const [wide, setWide] = useState(false);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [effects, setEffects] = useState(effectsNow);
  const [credits, setCredits] = useState(false);
  const { starred, toggle } = useStars();
  const searching = !!query.trim();

  // The effects list is fetched when it is first wanted: by its own tab or by a search.
  useEffect(() => {
    if (effects || !(searching || tab === 'effects')) return;
    let alive = true;
    loadEffects().then((l) => { if (alive) setEffects(l); }, () => undefined); // its shelf shows the failure and a retry
    return () => { alive = false; };
  }, [effects, searching, tab]);

  const entries = useMemo(() => instrumentEntries(project.synthPresets), [project.synthPresets]);
  const total = entries.length + GROOVE_PARTS.length + (effects?.length || 0) + STOCK_SOUNDS.length;
  const found = useMemo((): Partial<Record<Tab, number>> | null => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return {
      instruments: entries.filter((e) => words.every((w) => e.words.includes(w))).length,
      parts: GROOVE_SETS.filter((s) => matchesStyle(s, words)).length,
      effects: effects ? filterEffects(effects, query).length : undefined,
      hits: filterStockSounds(query).length,
    };
  }, [query, entries, effects]);

  const open = (t: Tab) => { setTab(t); onPreview(null); };
  const shelf: ShelfProps = { query, wide, preview, onPreview, starred, onStar: toggle, onlyStarred: onlyStarred && tab !== 'mine' };
  const Size = wide ? Minimize2 : Maximize2;

  return (
    <div
      className={cn('flex h-full w-full flex-shrink-0 flex-col border-white/5 bg-[var(--bo-console)] sm:border-r', wide ? 'sm:w-[34rem] lg:w-[42rem]' : 'sm:w-72')}
      data-testid="studio-browser"
      data-wide={wide}
    >
      <div className="bo-metal flex items-center gap-2 border-b px-2.5 py-1.5">
        <span className="bo-engrave text-xs">Sound library</span>
        <span className="bo-led ml-auto text-[11px]" title="Sounds and parts on these shelves">{effects ? total : `${total}+`}</span>
        <button type="button" onClick={() => setWide((w) => !w)} aria-pressed={wide} aria-label={wide ? 'Make the library smaller' : 'Make the library bigger'} title={wide ? 'Smaller' : 'Bigger'} className="hidden h-6 w-6 items-center justify-center rounded text-[var(--bo-muted)] hover:text-[var(--bo-text)] sm:flex" data-testid="studio-browser-size">
          <Size className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <div className="flex border-b border-[var(--bo-edge)]" role="tablist" aria-label="Sound library">
        {TABS.map(([t, label, Icon, title]) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => open(t)} title={title} className="bo-tab relative flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[10px]" data-testid={`studio-browser-tab-${t}`}>
            <Icon className="h-4 w-4" aria-hidden />
            {label}
            {found?.[t] !== undefined && <span className="bo-led absolute right-1 top-1 text-[9px]" aria-label={`${found[t]} found`}>{found[t]}</span>}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 border-b border-[var(--bo-edge)] px-2 py-1.5">
        <div className="bo-well flex min-w-0 flex-1 items-center gap-1.5 rounded px-2">
          <Search className="h-3 w-3 flex-shrink-0 text-[var(--bo-muted)]" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${HINT[tab]}`} aria-label="Search the sound library" className="h-7 min-w-0 flex-1 bg-transparent text-xs text-[var(--bo-text)] outline-none placeholder:text-[var(--bo-muted)]" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="text-[var(--bo-muted)] hover:text-[var(--bo-text)]"><X className="h-3 w-3" aria-hidden /></button>}
        </div>
        {tab !== 'mine' && (
          <button type="button" onClick={() => setOnlyStarred((o) => !o)} aria-pressed={onlyStarred} aria-label="Show only starred sounds" title="Only starred" className={cn('flex h-7 w-7 flex-shrink-0 items-center justify-center rounded', onlyStarred ? 'bg-[var(--bo-amber-soft)] text-[var(--bo-amber)]' : 'text-[var(--bo-muted)] hover:text-[var(--bo-text)]')} data-testid="studio-only-starred">
            <Star className={cn('h-3.5 w-3.5', onlyStarred && 'fill-current')} aria-hidden />
          </button>
        )}
      </div>
      {/* Arrow keys move between the rows' own buttons. */}
      <div className="min-h-0 flex-1 overflow-y-auto" onKeyDown={walkRows} data-testid="studio-shelf">
        {tab === 'instruments' && <InstrumentShelf {...shelf} project={project} onAdd={onAddInstrument} />}
        {tab === 'parts' && <PartShelf {...shelf} songKey={`${project.key || 'C'} ${project.scale || 'minor'}`} onAddPart={onAddPart} onAddSet={onAddSet} />}
        {tab === 'effects' && <EffectShelf {...shelf} onAdd={onPlaceEffect} />}
        {tab === 'hits' && <HitShelf {...shelf} onAdd={onPlaceStock} />}
        {tab === 'mine' && <MineShelf query={query} onPlace={onPlaceItem} onImportFiles={onImportFiles} importing={importing} />}
      </div>
      {preview && !preview.error && (
        <button type="button" onClick={() => onPreview(null)} className="flex items-center justify-center gap-1.5 border-t border-[var(--bo-edge)] py-1.5 text-[11px] text-[var(--bo-soft)] hover:text-[var(--bo-text)]" data-testid="studio-preview-stop">
          <AudioLines className="h-3 w-3 text-[var(--bo-amber)]" aria-hidden /> {preview.loading ? 'Loading the sound…' : 'Stop listening'}
        </button>
      )}
      {tab !== 'mine' && (
        <button type="button" onClick={() => setCredits(true)} className="border-t border-[var(--bo-edge)] py-1.5 text-center text-[11px] text-[var(--bo-muted)] hover:text-[var(--bo-text)]" data-testid="studio-open-credits">
          Free to use in anything. Who recorded these?
        </button>
      )}
      {credits && <SoundCredits onClose={() => setCredits(false)} />}
    </div>
  );
}
