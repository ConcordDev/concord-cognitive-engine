'use client';

import { memo, useMemo } from 'react';
import type { DAWClip, AudioAssetMeta, DrumPattern } from '@/lib/daw/types';
import { patternToNotes } from '@/lib/daw/drum-steps';
import { columnsOf, detailedPeaks } from '@/lib/daw/wave-detail';
import { useAudio } from './engine-hooks';

export const MidiThumb = memo(function MidiThumb({ clip, pattern, width, height, top = 0 }: { /** Room left above the notes for the clip's name. */ top?: number; clip: DAWClip; /** Steps the clip plays instead of drawn notes. */ pattern?: DrumPattern; width: number; height: number }) {
  if (width < 8) return null;
  const drawn = pattern ? patternToNotes(pattern, 0) : clip.midiNotes || [];
  // Drums use a handful of notes far apart: give each its own row instead of a pitch scale.
  const rows = pattern ? [...new Set(drawn.map((n) => n.pitch))].sort((a, b) => a - b) : null;
  const notes = rows ? drawn.map((n) => ({ ...n, pitch: rows.indexOf(n.pitch) })) : drawn;
  if (!notes.length) return null;
  let lo = 127, hi = 0;
  for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  const span = Math.max(rows ? 4 : 12, hi - lo + 1);
  const len = clip.looped ? clip.loopLength : clip.lengthBeats;
  const reps = clip.looped ? Math.ceil(clip.lengthBeats / Math.max(0.25, len)) : 1;
  const bw = width / clip.lengthBeats;
  const rects = [];
  for (let r = 0; r < reps && rects.length < 600; r++) {
    for (const n of notes) {
      const x = (r * len + n.startBeat) * bw;
      if (x >= width) continue;
      const y = ((hi - n.pitch) / span) * (height - top - 4) + 2 + top;
      rects.push(<rect key={`${r}-${n.id}`} x={x} y={y} width={Math.max(1, Math.min(n.lengthBeats * bw, width - x) - 0.5)} height={rows ? Math.max(1.5, ((height - top - 4) / span) * 0.6) : Math.max(1.5, (height - top - 4) / span)} rx={0.5} />);
    }
  }
  return <svg width={width} height={height} className="pointer-events-none absolute inset-0 fill-white/70">{rects}</svg>;
});

export const WaveThumb = memo(function WaveThumb({ asset, clip, width, height, bpm }: { asset?: AudioAssetMeta; clip: DAWClip; width: number; height: number; bpm: number }) {
  const pcm = useAudio(asset?.id);
  const d = useMemo(() => {
    const peaks = pcm ? detailedPeaks(pcm) : asset?.waveformPeaks || [];
    if (!asset || !peaks.length || width < 4) return null;
    // A clip's offset and length count in finished sound, after any stretch.
    const total = Math.max(0.001, asset.duration * (clip.timeStretch || 1));
    const shown = (clip.lengthBeats * 60) / bpm;
    const from = (clip.offset || 0) / total;
    const cols = Math.max(2, Math.min(3000, Math.floor(width / 2)));
    const levels = columnsOf(clip.reversed ? [...peaks].reverse() : peaks, from, from + shown / total, cols, clip.seamless);
    const mid = height / 2;
    const x = (i: number) => ((i / (cols - 1)) * width).toFixed(1);
    const up = levels.map((v, i) => `${x(i)},${(mid - v * mid * 0.9 - 0.3).toFixed(1)}`);
    const down = levels.map((v, i) => `${x(i)},${(mid + v * mid * 0.9 + 0.3).toFixed(1)}`).reverse();
    return `M${up.join(' L')} L${down.join(' L')}Z`;
  }, [asset, pcm, clip.lengthBeats, clip.timeStretch, clip.offset, clip.seamless, clip.reversed, width, height, bpm]);
  if (!d) return null;
  return <svg width={width} height={height} className="pointer-events-none absolute inset-0"><path d={d} className="fill-white/60" /></svg>;
});
