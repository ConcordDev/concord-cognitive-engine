'use client';

import { useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import { STOCK_CATEGORIES, STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import { browseMusicLibrary, type LibraryItem } from '@/lib/daw/studio-api';
import { EFFECT_GROUPS, loadEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import { chopSlices, noteForSlice, samplePeaks, samplerAssetId, MAX_SLICES, type Chop, type SampleSlice } from '@/lib/daw/sampler';
import { cn } from '@/lib/utils';

const W = 256;
const H = 56;

const CHOPS: Array<{ id: string; label: string; make: (bpm: number) => Chop }> = [
  { id: 'hits', label: 'At each hit', make: () => ({ kind: 'transient' }) },
  { id: 'q', label: 'Every 1/4 note', make: (bpm) => ({ kind: 'beats', beats: 1, bpm }) },
  { id: 'e', label: 'Every 1/8 note', make: (bpm) => ({ kind: 'beats', beats: 0.5, bpm }) },
  { id: 's', label: 'Every 1/16 note', make: (bpm) => ({ kind: 'beats', beats: 0.25, bpm }) },
  { id: '4', label: '4 equal slices', make: () => ({ kind: 'equal', count: 4 }) },
  { id: '8', label: '8 equal slices', make: () => ({ kind: 'equal', count: 8 }) },
  { id: '16', label: '16 equal slices', make: () => ({ kind: 'equal', count: 16 }) },
];

/** Library files the sampler can load: audio with a file, not MIDI. */
export function samplerLibraryItems(items: LibraryItem[]): LibraryItem[] {
  return items.filter((i) => !!i.url && i.kind !== 'midi' && ['audio', 'loop', 'stem', 'sample'].includes(i.kind));
}

const clampPitch = (n: number) => Math.max(-24, Math.min(24, Math.round(n)));

/**
 * Sampler controls: what sample is loaded, a picture of it with its slices,
 * how to chop it, and pitch and envelope per slice. Slice N plays on the
 * drum grid's row N note, so the grid's rows trigger the slices in order.
 */
export function SamplerCard({ project, track, sample, onTrack, onLoadSample, onAudition, onDropItem, onImportFile }: {
  project: DAWProject;
  track: DAWTrack;
  sample: { channel: Float32Array; sampleRate: number } | null;
  onTrack: (patch: Partial<DAWTrack>, key?: string) => void;
  /** Load one of this song's audio files into the sampler. */
  onLoadSample?: (assetId: string) => void;
  /** Play a note on this track. */
  onAudition?: (pitch: number) => void;
  /** A sound dragged from the browser onto the card, or picked in the Sample list. */
  onDropItem?: (payload: string) => void;
  /** An audio file picked with Import, loaded into this sampler. */
  onImportFile?: (file: File) => void;
}) {
  const [chopId, setChopId] = useState('hits');
  const [sensitivity, setSensitivity] = useState(50);
  const [sliceIndex, setSliceIndex] = useState(0);
  const [over, setOver] = useState(false);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [effects, setEffects] = useState<SoundEffect[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  // Fetch the effects and My library the first time the list opens, not on every render.
  const loadLibrary = () => {
    if (library !== null) return;
    setLibrary([]);
    loadEffects().then(setEffects, () => { /* the rest of the list still works; opening it again tries again */ });
    void browseMusicLibrary().then((items) => setLibrary(samplerLibraryItems(items)));
  };
  const pickSource = (value: string) => {
    if (!value) return;
    if (value.startsWith('stock:')) {
      onDropItem?.(JSON.stringify({ type: 'stock', stockId: value.slice(6) }));
    } else if (value.startsWith('fx:')) {
      onDropItem?.(JSON.stringify({ type: 'effect', effectId: value.slice(3) }));
    } else if (value.startsWith('lib:')) {
      const item = library?.find((i) => i.id === value.slice(4));
      if (item) onDropItem?.(JSON.stringify({ type: 'library', item }));
    } else {
      onLoadSample?.(value);
    }
  };
  const slices: SampleSlice[] = (track.slices || []) as SampleSlice[];
  const at = Math.min(sliceIndex, Math.max(0, slices.length - 1));
  const slice = slices[at];
  const assetId = samplerAssetId(track);
  const asset = assetId ? project.audioAssets?.[assetId] : undefined;
  const assets = Object.values(project.audioAssets || {});
  const total = sample ? sample.channel.length / sample.sampleRate : 0;
  const peaks = useMemo(() => (sample ? samplePeaks(sample.channel, W / 2) : []), [sample]);

  const writeSlice = (patch: Partial<SampleSlice>, key?: string) => {
    if (!slice) return;
    onTrack({ slices: slices.map((s, n) => (n === at ? { ...s, ...patch } : s)) }, key);
  };
  const chop = () => {
    if (!sample) return;
    const spec = CHOPS.find((c) => c.id === chopId) || CHOPS[0];
    let c = spec.make(project.bpm || 120);
    if (c.kind === 'transient') c = { ...c, sensitivity: sensitivity / 100 };
    // Keep each slice's pitch where slices line up with the old ones, so re-chopping doesn't undo tuning.
    const next = chopSlices(sample.channel, sample.sampleRate, c).map((s, i) => ({ ...s, pitch: slices[i]?.pitch || 0 }));
    onTrack({ slices: next });
    setSliceIndex(0);
  };
  const pick = (i: number) => {
    setSliceIndex(i);
    const note = noteForSlice(i);
    if (note >= 0) onAudition?.(note);
  };

  return (
    <div
      className={cn('flex w-72 flex-shrink-0 flex-col gap-1.5 rounded-lg border bg-[var(--bo-panel-hi)] p-2 text-[10px] text-zinc-400', over ? 'border-violet-300' : 'border-violet-400/20')}
      onDragOver={(e) => { if (onDropItem) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const payload = e.dataTransfer.getData('application/x-concord-music');
        if (payload && onDropItem) { e.preventDefault(); onDropItem(payload); }
      }}
      data-testid="studio-sampler"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-violet-200">Sampler</span>
        {asset && <span className="truncate pl-2 text-zinc-300" title={asset.name}>{asset.name}</span>}
      </div>

      <div className="flex items-center gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-1">Sample
          <select
            aria-label="Sampler sample"
            value={assetId || ''}
            onFocus={loadLibrary}
            onPointerDown={loadLibrary}
            onChange={(e) => pickSource(e.target.value)}
            className="min-w-0 flex-1 rounded bg-black/40 px-1 py-0.5 text-zinc-100"
          >
            <option value="">Pick a sound…</option>
            {assets.length > 0 && (
              <optgroup label="This song">
                {assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </optgroup>
            )}
            {onDropItem && STOCK_CATEGORIES.map((c) => {
              const sounds = STOCK_SOUNDS.filter((s) => s.category === c.id);
              return sounds.length ? (
                <optgroup key={c.id} label={`Stock ${c.label.toLowerCase()}`}>
                  {sounds.map((s) => <option key={s.id} value={`stock:${s.id}`}>{s.name}</option>)}
                </optgroup>
              ) : null;
            })}
            {onDropItem && effects.length > 0 && EFFECT_GROUPS.map((g) => (
              <optgroup key={g.id} label={g.label}>
                {effects.filter((e) => e.group === g.id).map((e) => <option key={e.id} value={`fx:${e.id}`}>{e.name}</option>)}
              </optgroup>
            ))}
            {onDropItem && (
              <optgroup label="My library">
                {library === null || library.length === 0
                  ? <option value="" disabled>{library === null ? 'Open the list to load your sounds' : 'No sounds saved yet'}</option>
                  : library.map((i) => <option key={i.id} value={`lib:${i.id}`}>{i.title}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {onImportFile && (
          <>
            <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-zinc-200 hover:bg-white/10" title="Load an audio file from your device into the sampler">
              <Upload className="h-3 w-3" /> Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.ogg,.m4a"
              className="hidden"
              aria-label="Import a sound into the sampler"
              data-testid="studio-sampler-import"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportFile(f);
                e.target.value = '';
              }}
            />
          </>
        )}
      </div>

      {!sample && (
        <p className="text-zinc-500">Pick a sound above, import a file, or drag an audio clip or a browser sound onto this card.</p>
      )}

      {sample && (
        <>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="rounded bg-black/40" role="group" aria-label="Sample slices" data-testid="studio-sampler-wave">
            {peaks.map((v, i) => (
              <rect key={i} x={i * 2} y={H / 2 - (v * H) / 2} width={1.4} height={Math.max(1, v * H)} className="fill-violet-300/60" />
            ))}
            {total > 0 && slices.map((s, i) => {
              const x0 = (s.start / total) * W;
              const x1 = (s.end / total) * W;
              return (
                <g key={i}>
                  <rect
                    x={x0} y={0} width={Math.max(1, x1 - x0)} height={H}
                    className={cn('cursor-pointer', i === at ? 'fill-white/15' : 'fill-transparent hover:fill-white/5')}
                    onClick={() => pick(i)}
                    role="button"
                    aria-label={`Slice ${i + 1}`}
                  />
                  <line x1={x0} x2={x0} y1={0} y2={H} className="stroke-amber-300/80" strokeWidth={1} />
                </g>
              );
            })}
          </svg>

          <div className="flex items-center gap-1">
            <select aria-label="Chop by" value={chopId} onChange={(e) => setChopId(e.target.value)} className="min-w-0 flex-1 rounded bg-black/40 px-1 py-0.5 text-zinc-100">
              {CHOPS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button type="button" onClick={chop} className="rounded bg-white/10 px-2 py-0.5 text-zinc-100">Chop</button>
          </div>
          {chopId === 'hits' && (
            <label className="flex items-center gap-1">Sensitivity
              <input aria-label="Chop sensitivity" type="range" min={0} max={100} value={sensitivity} onChange={(e) => setSensitivity(Number(e.target.value))} className="h-1 flex-1" />
            </label>
          )}
          <div className="text-zinc-500">{slices.length ? `${slices.length} slice${slices.length === 1 ? '' : 's'} (up to ${MAX_SLICES}). Click one to hear it.` : 'Not chopped yet.'}</div>

          {slices.length > 0 && (
            <div className="flex items-center gap-1">
              <span>Tune all</span>
              {[-12, -1, 1, 12].map((d) => (
                <button key={d} type="button" aria-label={`Tune all slices ${d > 0 ? 'up' : 'down'} ${Math.abs(d)}`} onClick={() => onTrack({ slices: slices.map((s) => ({ ...s, pitch: clampPitch((s.pitch || 0) + d) })) })} className="rounded bg-white/5 px-1.5 py-0.5 text-zinc-300 hover:bg-white/10">
                  {d > 0 ? `+${d}` : d}
                </button>
              ))}
            </div>
          )}

          {slice && (
            <div className="space-y-1 border-t border-white/5 pt-1.5">
              <label className="flex items-center gap-1">Slice
                <select aria-label="Slice" value={at} onChange={(e) => pick(Number(e.target.value))} className="flex-1 rounded bg-black/40 px-1 text-zinc-100">
                  {slices.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1">Pitch
                <input aria-label="Slice pitch" type="range" min={-24} max={24} value={slice.pitch || 0} onChange={(e) => writeSlice({ pitch: clampPitch(Number(e.target.value)) }, `slice-pitch-${track.id}-${at}`)} className="h-1 flex-1" />
                <span className="w-9 text-right tabular-nums text-zinc-300">{(slice.pitch || 0) > 0 ? '+' : ''}{slice.pitch || 0} st</span>
              </label>
              <label className="flex items-center gap-1"><input aria-label="Slice reverse" type="checkbox" checked={!!slice.reverse} onChange={(e) => writeSlice({ reverse: e.target.checked })} />Reverse</label>
              <label className="flex items-center gap-1">Attack<input aria-label="Slice attack" type="range" min={0.001} max={1} step={0.001} value={slice.attack ?? 0.005} onChange={(e) => writeSlice({ attack: Number(e.target.value) }, `slice-a-${track.id}-${at}`)} className="h-1 flex-1" /></label>
              <label className="flex items-center gap-1">Decay<input aria-label="Slice decay" type="range" min={0.01} max={2} step={0.01} value={slice.decay ?? 0.1} onChange={(e) => writeSlice({ decay: Number(e.target.value) }, `slice-d-${track.id}-${at}`)} className="h-1 flex-1" /></label>
              <label className="flex items-center gap-1">Sustain<input aria-label="Slice sustain" type="range" min={0} max={1} step={0.01} value={slice.sustain ?? 0.8} onChange={(e) => writeSlice({ sustain: Number(e.target.value) }, `slice-s-${track.id}-${at}`)} className="h-1 flex-1" /></label>
              <label className="flex items-center gap-1">Release<input aria-label="Slice release" type="range" min={0.01} max={2} step={0.01} value={slice.release ?? 0.05} onChange={(e) => writeSlice({ release: Number(e.target.value) }, `slice-r-${track.id}-${at}`)} className="h-1 flex-1" /></label>
            </div>
          )}
        </>
      )}
    </div>
  );
}
