/**
 * Turn a recording into notes, several at a time, with Basic Pitch (Spotify,
 * Apache-2.0; models/basic-pitch.onnx). The decoding follows the reference
 * implementation: notes start at onset peaks and last while their pitch keeps
 * sounding, then anything still loud and unclaimed becomes a note as well.
 */
export const NOTE_RATE = 22050;
const HOP = 256;
const WINDOW = NOTE_RATE * 2 - HOP;
const TRIM = 15;
const STEP = WINDOW - TRIM * 2 * HOP;
const FRAMES = 172;
const KEYS = 88;
const LOWEST = 21;
/** Frames a note may dip below the threshold before it counts as over. */
const PATIENCE = 11;

/** Run the model over a whole mono recording at NOTE_RATE. `run(window)` resolves to { note, onset }, each FRAMES × KEYS. */
export async function listen(x, run) {
  const keep = FRAMES - TRIM * 2;
  const windows = Math.ceil((x.length + TRIM * HOP) / STEP);
  const note = [];
  const onset = [];
  const times = [];
  for (let w = 0; w < windows; w++) {
    const input = new Float32Array(WINDOW);
    const from = w * STEP - TRIM * HOP;
    for (let i = 0; i < WINDOW; i++) input[i] = x[from + i] || 0;
    const got = await run(input);
    for (let f = 0; f < keep; f++) {
      const t = (w * STEP + f * HOP) / NOTE_RATE;
      if (t * NOTE_RATE >= x.length) break;
      // Windows overlap by a fraction of a frame; keep time moving forwards.
      if (times.length && t <= times[times.length - 1] + 1e-4) continue;
      const at = (f + TRIM) * KEYS;
      note.push(Float32Array.from(got.note.subarray(at, at + KEYS)));
      onset.push(Float32Array.from(got.onset.subarray(at, at + KEYS)));
      times.push(t);
    }
  }
  return { note, onset, times };
}

/**
 * @returns {{ start:number, end:number, pitch:number, velocity:number }[]} seconds and MIDI notes
 */
export function readNotes({ note, onset, times }, { onsetAt = 0.5, holdAt = 0.3, shortest = 0.12, low = 21, high = 108 } = {}) {
  const n = note.length;
  if (n < 4) return [];
  const minFrames = Math.max(2, Math.round((shortest * NOTE_RATE) / HOP));
  const inRange = (k) => k + LOWEST >= low && k + LOWEST <= high;
  const left = note.map((row) => Float32Array.from(row, (v, k) => (inRange(k) ? v : 0)));
  // A sudden rise in a pitch is a new note even where the onset detector missed it.
  let topOnset = 0;
  let topRise = 0;
  const rise = note.map((row, f) => Float32Array.from(row, (v, k) => {
    if (inRange(k)) topOnset = Math.max(topOnset, onset[f][k]);
    if (f < 2 || !inRange(k)) return 0;
    const d = Math.max(0, Math.min(v - note[f - 1][k], v - note[f - 2][k]));
    topRise = Math.max(topRise, d);
    return d;
  }));
  const starts = onset.map((row, f) => Float32Array.from(row, (v, k) => (inRange(k) ? Math.max(v, topRise > 0 ? (rise[f][k] * topOnset) / topRise : 0) : 0)));
  const out = [];
  const claim = (f, k) => { left[f][k] = 0; if (k > 0) left[f][k - 1] = 0; if (k < KEYS - 1) left[f][k + 1] = 0; };
  const add = (a, b, k) => {
    let sum = 0;
    for (let f = a; f < b; f++) sum += note[f][k];
    out.push({ start: times[a], end: times[Math.min(n - 1, b)], pitch: k + LOWEST, velocity: Math.max(1, Math.min(127, Math.round((127 * sum) / (b - a)))) });
  };
  for (let f = n - 2; f > 0; f--) {
    for (let k = KEYS - 1; k >= 0; k--) {
      const v = starts[f][k];
      if (v < onsetAt || v <= starts[f - 1][k] || v <= starts[f + 1][k]) continue;
      let i = f + 1;
      let quiet = 0;
      while (i < n - 1 && quiet < PATIENCE) { quiet = left[i][k] < holdAt ? quiet + 1 : 0; i++; }
      i -= quiet;
      if (i - f <= minFrames) continue;
      for (let j = f; j < i; j++) claim(j, k);
      add(f, i, k);
    }
  }
  // Loudest first, whatever is still sounding.
  const rest = [];
  for (let f = 1; f < n - 1; f++) for (let k = 0; k < KEYS; k++) if (left[f][k] > holdAt) rest.push([left[f][k], f, k]);
  rest.sort((a, b) => b[0] - a[0]);
  for (const [, mid, k] of rest) {
    if (left[mid][k] <= holdAt) continue;
    const walk = (dir) => {
      let i = mid + dir;
      let quiet = 0;
      while (i > 0 && i < n - 1 && quiet < PATIENCE) { quiet = left[i][k] < holdAt ? quiet + 1 : 0; claim(i, k); i += dir; }
      return i - dir * (1 + quiet);
    };
    left[mid][k] = 0;
    const b = walk(1);
    const a = walk(-1);
    if (b - a > minFrames) add(a, b, k);
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** One note at a time, for a bass or a lead: where notes overlap, the stronger one plays and the other gives way. */
export function oneVoice(notes, { join = 0.04 } = {}) {
  const out = [];
  for (const raw of [...notes].sort((a, b) => a.start - b.start || b.velocity - a.velocity)) {
    const note = { ...raw };
    const last = out[out.length - 1];
    if (last && note.start < last.end - 0.01) {
      // An octave ghost or a weaker overlap doesn't interrupt the line.
      if (note.start - last.start < 0.05 || note.velocity < last.velocity * 0.8) {
        if (note.end <= last.end + 0.05) continue;
        note.start = last.end;
      } else last.end = note.start;
    }
    if (last && note.pitch === last.pitch && note.start - last.end < join && note.velocity < last.velocity * 1.15) { last.end = note.end; continue; }
    if (note.end - note.start > 0.05) out.push(note);
  }
  return out.filter((x) => x.end - x.start > 0.05);
}
