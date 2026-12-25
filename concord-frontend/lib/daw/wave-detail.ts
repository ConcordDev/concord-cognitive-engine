/**
 * Waveforms at the size they are shown. A project stores a short outline of
 * each recording so a session draws at once; when the audio itself is loaded,
 * the clip is drawn from that instead, so zooming in shows the real hits.
 */
import { computePeaks } from './project';

export const DETAIL_PER_SECOND = 100;
const kept = new WeakMap<Float32Array, number[]>();

/** Peak level every hundredth of a second. Worked out once per recording. */
export function detailedPeaks(pcm: { channels: Float32Array[]; sampleRate: number }): number[] {
  const first = pcm.channels[0];
  if (!first?.length) return [];
  let peaks = kept.get(first);
  if (!peaks) { peaks = computePeaks(pcm.channels, Math.max(400, Math.ceil((first.length / pcm.sampleRate) * DETAIL_PER_SECOND))); kept.set(first, peaks); }
  return peaks;
}

/** The loudest peak in each of `columns` slices of `from`..`to` (parts of the recording, 0 to 1). */
export function columnsOf(peaks: number[], from: number, to: number, columns: number, wrap = false): number[] {
  const n = peaks.length;
  const step = ((to - from) * n) / columns;
  return Array.from({ length: columns }, (_, i) => {
    const a = Math.floor(from * n + i * step);
    const z = Math.max(a + 1, Math.floor(from * n + (i + 1) * step));
    let m = 0;
    for (let j = a; j < z; j++) m = Math.max(m, peaks[wrap ? ((j % n) + n) % n : j] ?? 0);
    return m;
  });
}
